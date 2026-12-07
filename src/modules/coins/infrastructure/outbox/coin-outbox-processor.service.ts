import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { outboxEvents } from '@/core/database/schema';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import { BaseOutboxProcessor } from '@/common/outbox/base-outbox-processor';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import { CoinDomainEventBus } from '../../domain/events/coin-domain.event-bus';

import type { DrizzleDB } from '@/core/database/database.module';
import type { SchedulerLockResult } from '@/core/redis/scheduler-lock.helper';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import type { CoinReferenceType } from '../../domain/ports/coin-repository.port';
import type { CoinReason } from '../../domain/types/coin.types';

const COIN_OUTBOX_MAX_RETRIES = 8;
const COIN_OUTBOX_BASE_DELAY_SECONDS = 30;
const COIN_OUTBOX_BATCH_SIZE = 100;
const COIN_OUTBOX_LOCK_KEY = 'coin-outbox-processor:lock';
const COIN_OUTBOX_LOCK_TTL_MS = 55_000;

type CoinOutboxRow = BaseOutboxRow & {
  eventType: 'coin.added' | 'coin.spent';
};

type CoinTransactionOutboxPayload = {
  eventType: 'coin.added' | 'coin.spent';
  userId: string;
  reason: string;
  amount: number;
  newBalance: number;
  transactionId: string;
  balanceAfter: number;
  referenceType: CoinReferenceType | null;
  referenceId: string | null;
  metadata: Record<string, unknown>;
  ledgerCreatedAt: string;
  occurredAt: string;
};

@Injectable()
export class CoinOutboxProcessorService extends BaseOutboxProcessor<CoinOutboxRow> {
  protected readonly batchSize = COIN_OUTBOX_BATCH_SIZE;
  protected readonly maxRetries = COIN_OUTBOX_MAX_RETRIES;
  protected readonly baseDelaySeconds = COIN_OUTBOX_BASE_DELAY_SECONDS;
  protected readonly aggregateType = 'coin';
  protected readonly logPrefix = 'coin';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly eventBus: CoinDomainEventBus,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly circuit: RedisCircuitPort,
    @InjectPinoLogger(CoinOutboxProcessorService.name)
    private readonly logger: PinoLogger,
  ) {
    super();
  }

  @Cron('*/10 * * * * *')
  async processPendingEvents(): Promise<void> {
    const lockResult: SchedulerLockResult<never> = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.circuit,
      metrics: undefined,
      lockKey: COIN_OUTBOX_LOCK_KEY,
      lockTtlMs: COIN_OUTBOX_LOCK_TTL_MS,
      job: 'coin_outbox_processor',
    });

    if (!lockResult.acquired) {
      this.logger.debug({
        event: 'coin_outbox_processor_skipped_lock',
        reason: lockResult.reason,
      });
      return;
    }

    try {
      const result = await this.runProcessPendingEvents(this.db);
      if (result.processed > 0) {
        this.logger.info({
          event: 'coin_outbox_processor_completed',
          processedCount: result.processed,
          idempotencyConflicts: result.idempotencyConflicts,
          movedToDlq: result.movedToDlq,
          scannedCount: result.scanned,
        });
      }
      if (result.failed > 0) {
        this.logger.error({
          event: 'coin_outbox_processor_failed',
          failed: result.failed,
          retried: result.retried,
          movedToDlq: result.movedToDlq,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'coin_outbox_processor_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      await this.cache.releaseAdvisoryLock(COIN_OUTBOX_LOCK_KEY, lockResult.token).catch((err) => {
        this.logger.warn({
          event: 'coin_outbox_processor_lock_release_failed',
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  }

  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    const count = await this.runMonitorDeadLetterQueue(this.db);
    if (count > 0) {
      this.logger.error({
        event: 'coin_outbox_dlq_alert',
        totalDlqEvents: count,
      });
    }
  }

  protected dispatch(row: CoinOutboxRow): Promise<void> {
    if (row.eventType === 'coin.added' || row.eventType === 'coin.spent') {
      return this.dispatchInStorage(row, () =>
        this.dispatchCoinTransaction(row.payload as unknown as CoinTransactionOutboxPayload),
      );
    }
    return Promise.reject(
      new Error(`Unsupported coin outbox event type: ${String(row.eventType)}`),
    );
  }

  private dispatchInStorage(row: CoinOutboxRow, fn: () => Promise<void>): Promise<void> {
    const correlationId = row.correlationId ?? createCorrelationId();
    let captured: unknown;
    let pending: Promise<void> | null = null;
    correlationIdStorage.run({ correlationId }, () => {
      try {
        pending = Promise.resolve(fn());
      } catch (err) {
        captured = err;
      }
    });
    if (captured !== undefined) {
      const reason = captured instanceof Error ? captured.message : JSON.stringify(captured);
      return Promise.reject(new Error(reason));
    }
    return pending ?? Promise.resolve();
  }

  private dispatchCoinTransaction(payload: CoinTransactionOutboxPayload): Promise<void> {
    const occurredAt = new Date(payload.occurredAt ?? payload.ledgerCreatedAt);
    const balanceAfter = Number(payload.balanceAfter ?? payload.newBalance);
    const amount = Number(payload.amount);
    const referenceType = payload.referenceType ?? null;
    const reason = payload.reason as CoinReason;

    this.eventBus.emitBalanceChanged({
      eventType: 'coin.balance_changed',
      userId: payload.userId,
      delta: amount,
      reason,
      newBalance: balanceAfter,
      referenceType,
      referenceId: payload.referenceId,
      timestamp: occurredAt,
    });

    this.eventBus.emitTransactionRecorded({
      eventType: 'coin.transaction_recorded',
      transactionId: payload.transactionId,
      userId: payload.userId,
      reason,
      amount,
      balanceAfter,
      referenceType,
      referenceId: payload.referenceId,
      timestamp: occurredAt,
    });
    return Promise.resolve();
  }

  protected override onIdempotencyConflict(row: CoinOutboxRow): void {
    this.logger.debug({
      event: 'coin_outbox_event_skipped_idempotent',
      outboxEventId: row.eventId,
      eventType: row.eventType,
    });
  }

  protected override isIdempotencyConflict(error: unknown): boolean {
    if (error instanceof Error) {
      const msg = error.message.toLowerCase();
      return (
        msg.includes('duplicate') ||
        msg.includes('23505') ||
        msg.includes('unique constraint') ||
        msg.includes('unique violation')
      );
    }
    return false;
  }

  /** @internal exposed for spec */
  public __dbForTests(): DrizzleDB {
    return this.db;
  }

  /** @internal exposed for spec */
  public __outboxEventsTableForTests(): typeof outboxEvents {
    return outboxEvents;
  }
}
