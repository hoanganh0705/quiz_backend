import { parseArgs } from 'node:util';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  outboxDlqWhere,
  outboxLiveWhere,
  outboxPendingWhere,
  outboxProcessedWhere,
} from '@/common/outbox/outbox-predicates';
import { outboxEvents } from '@/core/database/schema';
import type { CliDb } from './shared/cli-db';
import { redactSensitiveValue } from './shared/cli-redaction';

export const ALLOW_PROD_OUTBOX_ENV_VAR = 'ALLOW_PROD_OUTBOX_OPERATIONS';
export const OUTBOX_BULK_LIMIT = 500;
export const OUTBOX_INSPECT_DEFAULT_LIMIT = 50;
export const OUTBOX_INSPECT_MAX_LIMIT = 500;

export type RecoveryAction = 'retry' | 'discard';
export type OutboxStatusFilter = 'dlq' | 'live' | 'pending' | 'processed';

export type OutboxRow = typeof outboxEvents.$inferSelect;

export interface OutboxOutput {
  log: (line: string) => void;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string): boolean => UUID_PATTERN.test(value);

export const formatOutboxRow = (row: OutboxRow, includeRawPayload = false): string =>
  JSON.stringify({
    eventId: row.eventId,
    aggregateType: row.aggregateType,
    eventType: row.eventType,
    attemptCount: row.attemptCount,
    createdAt: row.createdAt,
    lastAttemptAt: row.lastAttemptAt,
    nextAttemptAt: row.nextAttemptAt,
    failedAt: row.failedAt,
    dlqReason: row.dlqReason,
    lastError: row.lastError,
    correlationId: row.correlationId,
    payload: includeRawPayload ? row.payload : redactSensitiveValue(row.payload),
  });

export const OUTBOX_USAGE = `Usage:
  pnpm outbox:inspect [--event-id=<uuid>] [--status=<dlq|live|pending|processed>] [--aggregate=<name>] [--limit=<n>] [--include-payload]
  pnpm outbox:retry   --event-id=<uuid>
  pnpm outbox:retry   --all
  pnpm outbox:discard --event-id=<uuid> --reason="<text>"
  pnpm outbox:discard --all --reason="<text>"

Subcommands:
  inspect   List or show outbox events. Defaults to the 50 most recent across all statuses.
            Sensitive/PII payload keys are redacted by default; pass --include-payload to show raw payloads.
  retry     Clear failedAt/dlqReason and reset attempt counters; the processor will re-attempt on its next tick.
            Targets a single event by default; pass --all to retry up to ${OUTBOX_BULK_LIMIT} DLQ events per run.
  discard   Mark an event as operator-rejected (sets both failedAt and dlqReason). Requires --reason.
            Targets a single event by default; pass --all to discard up to ${OUTBOX_BULK_LIMIT} DLQ events per run.

Environment:
  DATABASE_URL                       Postgres connection string (required).
  ALLOW_PROD_OUTBOX_OPERATIONS=true  Required to run in production.
  NODE_ENV=production                Implies the safety check above.`;

export interface ParsedInspectOptions {
  eventId: string | null;
  status: OutboxStatusFilter | null;
  aggregate: string | null;
  limit: number;
  includePayload: boolean;
}

export const parseInspectArgs = (args: readonly string[]): ParsedInspectOptions => {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      'event-id': { type: 'string' },
      status: { type: 'string' },
      aggregate: { type: 'string' },
      limit: { type: 'string' },
      'include-payload': { type: 'boolean', default: false },
    },
    allowPositionals: true,
    strict: true,
  });

  const rawLimit = values.limit !== undefined ? Number(values.limit) : OUTBOX_INSPECT_DEFAULT_LIMIT;
  if (!Number.isInteger(rawLimit) || rawLimit <= 0) {
    throw new Error(`--limit must be a positive integer, got: ${values.limit}`);
  }
  const limit = Math.min(rawLimit, OUTBOX_INSPECT_MAX_LIMIT);

  let status: OutboxStatusFilter | null = null;
  if (values.status !== undefined) {
    if (
      values.status !== 'dlq' &&
      values.status !== 'live' &&
      values.status !== 'pending' &&
      values.status !== 'processed'
    ) {
      throw new Error(`--status must be one of dlq|live|pending|processed (got: ${values.status})`);
    }
    status = values.status;
  }

  const eventId = values['event-id'] ?? positionals.find(isUuid) ?? null;
  if (eventId !== null && !isUuid(eventId)) {
    throw new Error(`--event-id must be a UUID, got: ${eventId}`);
  }

  const aggregate =
    values.aggregate !== undefined && values.aggregate.trim().length > 0
      ? values.aggregate.trim()
      : null;

  return {
    eventId,
    status,
    aggregate,
    limit,
    includePayload: values['include-payload'] === true,
  };
};

export interface ParsedRecoverOptions {
  eventId: string | null;
  all: boolean;
  reason: string | null;
}

export const parseRecoverArgs = (
  action: RecoveryAction,
  args: readonly string[],
): ParsedRecoverOptions => {
  const { values, positionals } = parseArgs({
    args: [...args],
    options: {
      'event-id': { type: 'string' },
      all: { type: 'boolean', default: false },
      reason: { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  });

  const all = values.all === true;
  const eventId = values['event-id'] ?? positionals.find(isUuid) ?? null;
  const reason =
    values.reason !== undefined && values.reason.trim().length > 0 ? values.reason.trim() : null;

  if (all && eventId !== null) {
    throw new Error(`outbox:${action} accepts either --event-id=<uuid> or --all, not both`);
  }
  if (!all && eventId === null) {
    throw new Error(`outbox:${action} requires either --event-id=<uuid> or --all`);
  }
  if (eventId !== null && !isUuid(eventId)) {
    throw new Error(`--event-id must be a UUID, got: ${eventId}`);
  }
  if (action === 'discard' && reason === null) {
    throw new Error('outbox:discard requires --reason so the DLQ reason is auditable');
  }

  return { eventId, all, reason };
};

export const inspectOutbox = async (
  db: CliDb,
  args: readonly string[],
  out: OutboxOutput = console,
  nowIso: string = new Date().toISOString(),
): Promise<void> => {
  const opts = parseInspectArgs(args);

  if (opts.eventId !== null) {
    const rows = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.eventId, opts.eventId))
      .limit(1);

    if (rows.length === 0) {
      out.log(`(no event with event_id=${opts.eventId})`);
      return;
    }
    out.log(formatOutboxRow(rows[0], opts.includePayload));
    return;
  }

  const aggregate = opts.aggregate ?? undefined;
  let whereClause: SQL | undefined;
  if (opts.status === 'dlq') {
    whereClause = outboxDlqWhere(aggregate);
  } else if (opts.status === 'live') {
    whereClause = outboxLiveWhere(nowIso, aggregate);
  } else if (opts.status === 'pending') {
    whereClause = outboxPendingWhere(nowIso, aggregate);
  } else if (opts.status === 'processed') {
    whereClause = outboxProcessedWhere(aggregate);
  } else if (aggregate !== undefined) {
    whereClause = eq(outboxEvents.aggregateType, aggregate);
  }

  const baseQuery = db
    .select()
    .from(outboxEvents)
    .orderBy(desc(outboxEvents.createdAt))
    .limit(opts.limit);

  const rows = whereClause !== undefined ? await baseQuery.where(whereClause) : await baseQuery;

  if (rows.length === 0) {
    out.log(
      `(no events matching filters: status=${opts.status ?? '*'}, aggregate=${opts.aggregate ?? '*'})`,
    );
    return;
  }

  out.log(
    `[outbox:inspect] ${rows.length} event(s) — status=${opts.status ?? 'all'}, aggregate=${opts.aggregate ?? '*'}, limit=${opts.limit}`,
  );
  for (const row of rows) {
    out.log(formatOutboxRow(row, opts.includePayload));
  }
};

export const recoverOutbox = async (
  db: CliDb,
  action: RecoveryAction,
  args: readonly string[],
  out: OutboxOutput = console,
  nowIso: string = new Date().toISOString(),
): Promise<void> => {
  const opts = parseRecoverArgs(action, args);

  if (opts.all) {
    const dlqClause = outboxDlqWhere();
    const candidates = await db
      .select({ eventId: outboxEvents.eventId })
      .from(outboxEvents)
      .where(dlqClause)
      .orderBy(asc(outboxEvents.createdAt))
      .limit(OUTBOX_BULK_LIMIT);

    if (candidates.length === 0) {
      out.log(`[outbox:${action}] no DLQ events to operate on`);
      return;
    }

    const candidateIds = candidates.map((row) => row.eventId);
    const boundedWhere = and(dlqClause, inArray(outboxEvents.eventId, candidateIds));

    if (action === 'retry') {
      const result = await db
        .update(outboxEvents)
        .set({
          failedAt: null,
          dlqReason: null,
          lastError: null,
          attemptCount: 0,
          lastAttemptAt: null,
          nextAttemptAt: nowIso,
        })
        .where(boundedWhere)
        .returning({ eventId: outboxEvents.eventId });

      const moreHint =
        candidates.length === OUTBOX_BULK_LIMIT
          ? ' (batch cap reached; re-run if more DLQ events remain)'
          : '';
      out.log(
        `[outbox:retry] re-queued ${result.length} DLQ event(s); the next processor tick will pick them up${moreHint}`,
      );
      return;
    }

    const result = await db
      .update(outboxEvents)
      .set({
        failedAt: sql`COALESCE(${outboxEvents.failedAt}, ${nowIso})`,
        dlqReason: `discarded_by_operator:${opts.reason}`,
      })
      .where(boundedWhere)
      .returning({ eventId: outboxEvents.eventId });

    const moreHint =
      candidates.length === OUTBOX_BULK_LIMIT
        ? ' (batch cap reached; re-run if more DLQ events remain)'
        : '';
    out.log(
      `[outbox:discard] discarded ${result.length} DLQ event(s) with reason: ${opts.reason}${moreHint}`,
    );
    return;
  }

  const eventId = opts.eventId!;
  const existing = await db
    .select()
    .from(outboxEvents)
    .where(eq(outboxEvents.eventId, eventId))
    .limit(1);

  if (existing.length === 0) {
    throw new Error(`No outbox event found with event_id=${eventId}`);
  }

  const row = existing[0];
  if (row.processedAt !== null) {
    throw new Error(
      `Event ${eventId} is already processed at ${row.processedAt}; refusing to ${action}.`,
    );
  }

  if (action === 'retry') {
    const updated = await db
      .update(outboxEvents)
      .set({
        failedAt: null,
        dlqReason: null,
        lastError: null,
        attemptCount: 0,
        lastAttemptAt: null,
        nextAttemptAt: nowIso,
      })
      .where(and(eq(outboxEvents.eventId, eventId), isNull(outboxEvents.processedAt)))
      .returning({ eventId: outboxEvents.eventId });

    if (updated.length === 0) {
      throw new Error(`Event ${eventId} was processed concurrently; refusing to retry.`);
    }

    out.log(
      `[outbox:retry] event ${eventId} (${row.aggregateType}:${row.eventType}) re-queued; the next processor tick will pick it up`,
    );
    return;
  }

  const updated = await db
    .update(outboxEvents)
    .set({
      failedAt: sql`COALESCE(${outboxEvents.failedAt}, ${nowIso})`,
      dlqReason: `discarded_by_operator:${opts.reason}`,
    })
    .where(and(eq(outboxEvents.eventId, eventId), isNull(outboxEvents.processedAt)))
    .returning({ eventId: outboxEvents.eventId });

  if (updated.length === 0) {
    throw new Error(`Event ${eventId} was processed concurrently; refusing to discard.`);
  }

  out.log(
    `[outbox:discard] event ${eventId} (${row.aggregateType}:${row.eventType}) discarded with reason: ${opts.reason}`,
  );
};

export const isHelpRequest = (
  subcommand: string | undefined,
  subArgs: readonly string[],
): boolean =>
  subcommand === undefined ||
  subcommand === 'help' ||
  subcommand === '--help' ||
  subcommand === '-h' ||
  subArgs.includes('--help') ||
  subArgs.includes('-h');
