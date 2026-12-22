import { and, asc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import { outboxEvents } from '@/core/database/schema';
import { TracingProvider } from '@/core/observability/tracing.provider';

import { outboxDlqWhere, outboxLiveWhere } from './outbox-predicates';
import { OutboxPayloadValidationError } from './payload-schema';

import type { DrizzleDB } from '@/core/database/database.module';

/**
 * Run async tasks with a concurrency cap using chunks + Promise.all.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  for (let i = 0; i < items.length; i += limit) {
    const chunk = items.slice(i, i + limit);
    const chunkResults = await Promise.all(chunk.map((item) => fn(item)));
    for (let j = 0; j < chunkResults.length; j += 1) {
      results[i + j] = chunkResults[j];
    }
  }
  return results;
}

/**
 * Shape of the row every outbox processor operates on. The base
 * processor reads exactly these columns so the per-aggregate
 * subclasses only have to provide a `dispatch` callback.
 */
export type BaseOutboxRow = {
  eventId: string;
  aggregateType: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
  attemptCount: number;
  idempotencyKey: string | null;
  correlationId: string | null;
};

/**
 * Hooks a concrete outbox processor must implement. The base
 * supplies the row selection, idempotency-conflict detection,
 * retry scheduling, and DLQ movement; subclasses only have to
 * translate the row into a domain side-effect.
 */
export abstract class BaseOutboxProcessor<T extends BaseOutboxRow = BaseOutboxRow> {
  /** Cron-driven batch size. */
  protected abstract readonly batchSize: number;

  /** Maximum attempts before moving the row to DLQ. */
  protected abstract readonly maxRetries: number;

  /** Base delay in seconds for exponential backoff. */
  protected abstract readonly baseDelaySeconds: number;

  /**
   * The aggregate this processor drains. Used by the base to
   * scope the row selection and the DLQ monitor query so a single
   * outbox table can be partitioned across many processors
   * without cross-talk.
   */
  protected abstract readonly aggregateType: string;

  /** Logger event-name prefix (e.g. `payment`, `attempt_xp`). */
  protected abstract readonly logPrefix: string;

  /**
   * Lease duration (seconds) applied to `nextAttemptAt` inside the short
   * `FOR UPDATE SKIP LOCKED` claim transaction so concurrent replicas cannot
   * pick up the same rows while this worker dispatches them. If the worker
   * crashes mid-dispatch, the lease automatically expires and another replica
   * can retry the row.
   */
  protected readonly leaseSeconds: number = 300;

  /**
   * Optional tracing dependency. Subclasses inject via the base constructor
   * to enable structured spans around the drain loop and dispatch path.
   */
  protected tracing: TracingProvider | undefined;

  /**
   * Translate the row into a domain side-effect. Throw on
   * permanent failure (will be retried) or return normally on
   * success. Throwing an `OutboxIdempotencyConflictError` (or a
   * subclass) signals the row should be marked processed without
   * retrying — the partial unique index on `idempotency_key` is
   * what triggers it.
   */
  protected abstract dispatch(row: T): Promise<void> | void;

  /**
   * Construct the Drizzle WHERE fragment used to fetch the next
   * batch. Default selects every pending, non-DLQ row whose
   * `nextAttemptAt` is at or before the current tick. Subclasses
   * can override to add an `eventType` filter (e.g. attempt-xp
   * processors scope to `attempt.xp_to_publish` only).
   */
  protected buildPendingWhere(nowIso: string): SQL {
    return outboxLiveWhere(nowIso, this.aggregateType, this.buildAggregateFilter());
  }

  /**
   * Aggregate-specific extra filters (e.g. pin a single
   * `eventType` or add a `correlationId` scope). Default is a
   * `TRUE` literal so subclasses only override when they need to
   * narrow the batch.
   */
  protected buildAggregateFilter(): SQL | undefined {
    return undefined;
  }

  /**
   * Construct the Drizzle WHERE fragment for the DLQ monitor.
   * Selects rows that have been moved to DLQ but not yet marked
   * processed.
   */
  protected buildDlqWhere(): SQL {
    return outboxDlqWhere(this.aggregateType);
  }

  /**
   * Atomically claim up to `batchSize` pending rows inside a short transaction
   * using `FOR UPDATE SKIP LOCKED`, bumping `nextAttemptAt` by `leaseSeconds`
   * before committing the claim so concurrent replicas skip these rows while
   * dispatch runs outside the claim transaction.
   */
  private async claimPendingRows(db: DrizzleDB, nowIso: string): Promise<T[]> {
    const selectPending = async (executor: DrizzleDB): Promise<T[]> =>
      (await executor
        .select({
          eventId: outboxEvents.eventId,
          aggregateType: outboxEvents.aggregateType,
          eventType: outboxEvents.eventType,
          payload: outboxEvents.payload,
          createdAt: outboxEvents.createdAt,
          attemptCount: outboxEvents.attemptCount,
          idempotencyKey: outboxEvents.idempotencyKey,
          correlationId: outboxEvents.correlationId,
        })
        .from(outboxEvents)
        .where(this.buildPendingWhere(nowIso))
        .orderBy(asc(outboxEvents.createdAt))
        .limit(this.batchSize)
        .for('update', { skipLocked: true })) as T[];

    if (typeof db.transaction !== 'function') {
      return selectPending(db);
    }

    const leaseUntil = new Date(nowIso);
    leaseUntil.setUTCSeconds(leaseUntil.getUTCSeconds() + this.leaseSeconds);
    const leaseUntilIso = leaseUntil.toISOString();

    return db.transaction(async (tx) => {
      const claimed = await selectPending(tx as unknown as DrizzleDB);
      if (claimed.length === 0) {
        return claimed;
      }

      await tx
        .update(outboxEvents)
        .set({
          nextAttemptAt: leaseUntilIso,
          lastAttemptAt: nowIso,
        })
        .where(
          and(
            inArray(
              outboxEvents.eventId,
              claimed.map((row) => row.eventId),
            ),
            isNull(outboxEvents.processedAt),
          ),
        );

      return claimed;
    });
  }

  /**
   * Claim pending rows atomically via `FOR UPDATE SKIP LOCKED` + lease bump,
   * then dispatch and finalize each row independently with exponential backoff
   * / DLQ discipline. Returns counters so subclasses can log completion metrics.
   */
  async runProcessPendingEvents(db: DrizzleDB): Promise<{
    processed: number;
    failed: number;
    retried: number;
    movedToDlq: number;
    idempotencyConflicts: number;
    scanned: number;
  }> {
    const nowIso = new Date().toISOString();

    const dispatchLoop = async (spanAttrs: Record<string, string | number | boolean>) => {
      const rows = await this.claimPendingRows(db, nowIso);

      let processed = 0;
      let failed = 0;
      let retried = 0;
      let movedToDlq = 0;
      let idempotencyConflicts = 0;

      const dispatchResults = await runWithConcurrency(rows, 10, async (row) => {
        try {
          await this.dispatch(row);
          await this.markProcessed(db, row.eventId, nowIso);
          return { ok: true, processed: true, idempotencyConflict: false };
        } catch (error) {
          if (this.isIdempotencyConflict(error)) {
            await this.markProcessed(db, row.eventId, nowIso);
            return { ok: true, processed: false, idempotencyConflict: true };
          }
          return { ok: false, processed: false, idempotencyConflict: false, error };
        }
      });

      for (let i = 0; i < rows.length; i += 1) {
        const result = dispatchResults[i];
        if (!result) continue;
        if (result.idempotencyConflict) {
          processed += 1;
          idempotencyConflicts += 1;
          this.onIdempotencyConflict(rows[i]);
        } else if (result.ok) {
          processed += 1;
        } else {
          const outcome = await this.handleFailure(db, rows[i], result.error, nowIso);
          failed += 1;
          if (outcome === 'retried') retried += 1;
          if (outcome === 'dlq') movedToDlq += 1;
        }
      }

      spanAttrs['outbox.scanned'] = rows.length;
      spanAttrs['outbox.processed'] = processed;
      spanAttrs['outbox.failed'] = failed;
      spanAttrs['outbox.retried'] = retried;
      spanAttrs['outbox.movedToDlq'] = movedToDlq;
      spanAttrs['outbox.idempotencyConflicts'] = idempotencyConflicts;

      return {
        processed,
        failed,
        retried,
        movedToDlq,
        idempotencyConflicts,
        scanned: rows.length,
      };
    };

    if (!this.tracing) {
      return dispatchLoop({});
    }

    return this.tracing.withSpan(
      `outbox.drain.${this.aggregateType}`,
      { kind: 'internal', attributes: { 'outbox.aggregate': this.aggregateType } },
      async (span) => {
        const captured: Record<string, string | number | boolean> = {};
        const result = await dispatchLoop(captured);
        for (const [key, value] of Object.entries(captured)) {
          span.attributes[key] = value;
        }
        return result;
      },
    );
  }

  /**
   * DLQ monitor. Returns the total count of DLQ'd rows so a
   * subclass can decide whether to emit an alert log.
   */
  async runMonitorDeadLetterQueue(db: DrizzleDB): Promise<number> {
    const rows = await db
      .select({
        total: sql<number>`count(*)::int`,
      })
      .from(outboxEvents)
      .where(this.buildDlqWhere())
      .limit(1);

    if (!Array.isArray(rows) || rows.length === 0) return 0;
    const first = rows[0] as { total?: number } | undefined;
    return typeof first?.total === 'number' ? first.total : rows.length;
  }

  /**
   * Detect a unique-constraint violation against the partial
   * unique index on `outbox_events.idempotency_key`. The matcher
   * is intentionally conservative: PostgreSQL surfaces the
   * violation as a 23505 SQLSTATE, and the human-readable text
   * from the driver includes either `duplicate` or `unique`. We
   * intentionally do NOT match the bare substring `idempotency`
   * because application errors that JSON-stringify a payload
   * containing an `idempotencyKey` field would otherwise look
   * like a conflict.
   *
   * Subclasses that publish to Redis or downstream services may
   * encounter unique violations there. Override to broaden
   * detection to those drivers.
   */
  protected isIdempotencyConflict(error: unknown): boolean {
    if (error instanceof OutboxIdempotencyConflictError) return true;
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      return (
        msg.includes('duplicate') ||
        msg.includes('23505') ||
        // Match `unique constraint` or `unique violation` but not
        // bare `unique` substrings inside random payload fields.
        msg.includes('unique constraint') ||
        msg.includes('unique violation')
      );
    }
    return false;
  }

  /**
   * Detect a payload-shape error thrown by a producer-side
   * validator. Deterministic failures of this kind are not worth
   * retrying — the next attempt would fail identically — so the
   * base class moves the row straight to DLQ and logs the
   * validation reason as the DLQ reason.
   *
   * Subclasses can override to broaden the matcher (e.g. to also
   * catch domain-side validation errors that should not be
   * retried).
   */
  protected isDeterministicFailure(error: unknown): boolean {
    return error instanceof OutboxPayloadValidationError;
  }

  /**
   * Optional hook for subclasses to log the skipped row at debug
   * level. Default no-op.
   */
  protected onIdempotencyConflict(_row: T): void {}

  private async markProcessed(db: DrizzleDB, eventId: string, nowIso: string): Promise<void> {
    await db
      .update(outboxEvents)
      .set({
        processedAt: nowIso,
        lastAttemptAt: nowIso,
      })
      .where(and(eq(outboxEvents.eventId, eventId), isNull(outboxEvents.processedAt)));
  }

  protected async handleFailure(
    db: DrizzleDB,
    row: T,
    error: unknown,
    nowIso: string,
  ): Promise<'retried' | 'dlq'> {
    const nextAttemptCount = (row.attemptCount ?? 0) + 1;
    const lastError = error instanceof Error ? error.message : String(error);
    const isDeterministic = this.isDeterministicFailure(error);
    const isDlq = isDeterministic || nextAttemptCount > this.maxRetries;

    const updateValues: Record<string, unknown> = {
      attemptCount: nextAttemptCount,
      lastAttemptAt: nowIso,
      lastError,
    };

    if (isDlq) {
      updateValues['failedAt'] = nowIso;
      updateValues['dlqReason'] = isDeterministic
        ? `deterministic_failure:${lastError}`
        : `exhausted_retries:${lastError}`;
      updateValues['nextAttemptAt'] = nowIso;
    } else {
      updateValues['nextAttemptAt'] = computeNextAttemptIso(
        nextAttemptCount,
        nowIso,
        this.baseDelaySeconds,
      );
    }

    await db
      .update(outboxEvents)
      .set(updateValues)
      .where(and(eq(outboxEvents.eventId, row.eventId), isNull(outboxEvents.processedAt)));

    return isDlq ? 'dlq' : 'retried';
  }
}

/**
 * Throw from `dispatch` to mark the row as already processed
 * without retrying. Use when the side-effect should be skipped
 * because the underlying state already reflects the outcome
 * (e.g. the downstream row already exists from a previous run).
 */
export class OutboxIdempotencyConflictError extends Error {
  constructor(message = 'idempotency_conflict') {
    super(message);
    this.name = 'OutboxIdempotencyConflictError';
  }
}

export function computeNextAttemptIso(
  attemptCount: number,
  nowIso: string,
  baseDelaySeconds: number,
): string {
  const exponent = Math.max(0, attemptCount - 1);
  const delaySeconds = baseDelaySeconds * 2 ** exponent;
  const next = new Date(nowIso);
  next.setUTCSeconds(next.getUTCSeconds() + delaySeconds);
  return next.toISOString();
}
