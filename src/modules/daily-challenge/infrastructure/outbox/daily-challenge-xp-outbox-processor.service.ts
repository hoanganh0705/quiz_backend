import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { eq } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { outboxEvents } from '@/core/database/schema';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { EXTERNAL_EVENT_BUS_PRODUCER_PORT } from '@/common/events/common-external-event-bus';
import { BaseOutboxProcessor } from '@/common/outbox/base-outbox-processor';
import { parseDailyChallengeXpOutboxPayload } from '@/common/outbox/payload-schema';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import type { SQL } from 'drizzle-orm';
import type { DrizzleDB } from '@/core/database/database.module';
import type {
  ExternalEventBusProducerPort,
  ExternalXpEarnedEvent,
} from '@/common/events/common-external-event-bus';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';

const DAILY_CHALLENGE_OUTBOX_MAX_RETRIES = 8;
const DAILY_CHALLENGE_OUTBOX_BASE_DELAY_SECONDS = 30;
const DAILY_CHALLENGE_OUTBOX_BATCH_SIZE = 100;
const DAILY_CHALLENGE_DLQ_LOCK_KEY = 'daily-challenge-xp:outbox:dlq:lock';
const DAILY_CHALLENGE_DLQ_LOCK_TTL_MS = 60_000;

type DailyChallengeOutboxRow = BaseOutboxRow & {
  eventId: string;
  eventType: string;
};

@Injectable()
export class DailyChallengeXpOutboxProcessorService extends BaseOutboxProcessor<DailyChallengeOutboxRow> {
  protected readonly batchSize = DAILY_CHALLENGE_OUTBOX_BATCH_SIZE;
  protected readonly maxRetries = DAILY_CHALLENGE_OUTBOX_MAX_RETRIES;
  protected readonly baseDelaySeconds = DAILY_CHALLENGE_OUTBOX_BASE_DELAY_SECONDS;
  protected readonly aggregateType = 'daily_challenge';
  protected readonly logPrefix = 'daily_challenge_xp';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(EXTERNAL_EVENT_BUS_PRODUCER_PORT)
    private readonly externalEventBus: ExternalEventBusProducerPort,
    @InjectPinoLogger(DailyChallengeXpOutboxProcessorService.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(CACHE_PROVIDER)
    private readonly cache?: CacheProvider,
    @Optional()
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit?: RedisCircuitPort,
    @Optional()
    private readonly metrics?: MetricsRegistry,
  ) {
    super();
  }

  protected override buildAggregateFilter(): SQL | undefined {
    return eq(outboxEvents.eventType, 'daily_challenge.xp_to_publish');
  }

  async processPendingEvents(): Promise<{ processed: number; failed: number }> {
    const result = await this.runProcessPendingEvents(this.db);
    if (result.processed > 0 || result.failed > 0) {
      this.logger.info({
        event: 'daily_challenge_xp_outbox_completed',
        processed: result.processed,
        failed: result.failed,
        idempotencyConflicts: result.idempotencyConflicts,
        movedToDlq: result.movedToDlq,
        scannedCount: result.scanned,
      });
    }
    return { processed: result.processed, failed: result.failed };
  }

  @Cron('0 */5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    if (this.cache && this.redisCircuit) {
      const lock = await acquireSchedulerLockOrRecordSkip({
        cache: this.cache,
        circuit: this.redisCircuit,
        metrics: this.metrics,
        lockKey: DAILY_CHALLENGE_DLQ_LOCK_KEY,
        lockTtlMs: DAILY_CHALLENGE_DLQ_LOCK_TTL_MS,
        job: 'daily-challenge-xp-outbox-dlq-monitor',
      });
      if (!lock.acquired) {
        return;
      }
      try {
        await this.checkDlq();
      } finally {
        await this.cache.releaseAdvisoryLock(DAILY_CHALLENGE_DLQ_LOCK_KEY, lock.token);
      }
      return;
    }

    await this.checkDlq();
  }

  private async checkDlq(): Promise<void> {
    const count = await this.runMonitorDeadLetterQueue(this.db);
    if (count > 0) {
      this.logger.error({
        event: 'daily_challenge_xp_outbox_dlq_alert',
        count,
        detectedAt: new Date().toISOString(),
      });
    }
  }

  protected async dispatch(row: DailyChallengeOutboxRow): Promise<void> {
    const validated = parseDailyChallengeXpOutboxPayload(row.payload);
    const xpEvent: ExternalXpEarnedEvent = {
      eventType: 'external.xp.earned',
      userId: validated.userId,
      amount: validated.amount,
      source: 'bonus',
      idempotencyKey: validated.idempotencyKey,
      timestamp: new Date(validated.timestamp),
      correlationId: row.correlationId ?? validated.correlationId,
    };

    await this.externalEventBus.publishXpEarned(xpEvent);

    this.logger.debug({
      event: 'daily_challenge_xp_outbox_dispatched',
      userId: xpEvent.userId,
      challengeId: validated.challengeId,
      amount: xpEvent.amount,
      idempotencyKey: xpEvent.idempotencyKey,
    });
  }

  protected override onIdempotencyConflict(row: DailyChallengeOutboxRow): void {
    this.logger.debug({
      event: 'daily_challenge_xp_outbox_event_skipped_idempotent',
      outboxEventId: row.eventId,
      eventType: row.eventType,
    });
  }
}
