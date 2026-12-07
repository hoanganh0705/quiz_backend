import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import { BaseOutboxProcessor } from '@/common/outbox/base-outbox-processor';
import {
  parseAchievementAwardedOutboxPayload,
  parseBadgeRestoredOutboxPayload,
  parseBadgeRevokedOutboxPayload,
} from '@/common/outbox/payload-schema';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import { AchievementDomainEventBus } from '../../domain/events/achievement-domain.event-bus';

import type { DrizzleDB } from '@/core/database/database.module';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import type { AchievementDomainEvent } from '../../domain/events/achievement.events';

const ACHIEVEMENT_OUTBOX_MAX_RETRIES = 8;
const ACHIEVEMENT_OUTBOX_BASE_DELAY_SECONDS = 30;
const ACHIEVEMENT_OUTBOX_BATCH_SIZE = 100;
const ACHIEVEMENT_OUTBOX_LOCK_KEY = 'achievement:outbox:lock';
const ACHIEVEMENT_OUTBOX_LOCK_TTL_MS = 60_000;
const ACHIEVEMENT_OUTBOX_DLQ_LOCK_KEY = 'achievement:outbox:dlq:lock';
const ACHIEVEMENT_OUTBOX_DLQ_LOCK_TTL_MS = 60_000;

type AchievementOutboxRow = BaseOutboxRow & {
  eventType: string;
};

@Injectable()
export class AchievementOutboxProcessorService extends BaseOutboxProcessor<AchievementOutboxRow> {
  protected readonly batchSize = ACHIEVEMENT_OUTBOX_BATCH_SIZE;
  protected readonly maxRetries = ACHIEVEMENT_OUTBOX_MAX_RETRIES;
  protected readonly baseDelaySeconds = ACHIEVEMENT_OUTBOX_BASE_DELAY_SECONDS;
  protected readonly aggregateType = 'Achievement';
  protected readonly logPrefix = 'achievement';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly eventBus: AchievementDomainEventBus,
    @InjectPinoLogger(AchievementOutboxProcessorService.name)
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

  @Cron(CronExpression.EVERY_MINUTE)
  async processPendingEvents(): Promise<void> {
    await this.withOptionalLock(
      ACHIEVEMENT_OUTBOX_LOCK_KEY,
      ACHIEVEMENT_OUTBOX_LOCK_TTL_MS,
      'achievement-outbox',
      async () => {
        const result = await this.runProcessPendingEvents(this.db);
        if (result.processed > 0) {
          this.logger.info({
            event: 'achievement_outbox_processor_completed',
            processedCount: result.processed,
            idempotencyConflicts: result.idempotencyConflicts,
            movedToDlq: result.movedToDlq,
            scannedCount: result.scanned,
          });
        }
      },
    );
  }

  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    await this.withOptionalLock(
      ACHIEVEMENT_OUTBOX_DLQ_LOCK_KEY,
      ACHIEVEMENT_OUTBOX_DLQ_LOCK_TTL_MS,
      'achievement-outbox-dlq-monitor',
      async () => {
        const count = await this.runMonitorDeadLetterQueue(this.db);
        if (count > 0) {
          this.logger.error({
            event: 'achievement_outbox_dlq_alert',
            totalDlqEvents: count,
          });
        }
      },
    );
  }

  protected dispatch(row: AchievementOutboxRow): Promise<void> {
    const eventsToEmit = this.buildDomainEvents(row);
    const correlationId = row.correlationId ?? createCorrelationId();

    let captured: unknown;
    correlationIdStorage.run({ correlationId }, () => {
      try {
        for (const domainEvent of eventsToEmit) {
          this.eventBus.emit(domainEvent);
        }
      } catch (err) {
        captured = err;
      }
    });
    if (captured !== undefined) {
      const reason = captured instanceof Error ? captured.message : JSON.stringify(captured);
      return Promise.reject(new Error(reason));
    }
    return Promise.resolve();
  }

  protected override onIdempotencyConflict(row: AchievementOutboxRow): void {
    this.logger.debug({
      event: 'achievement_outbox_event_skipped_idempotent',
      outboxEventId: row.eventId,
      eventType: row.eventType,
    });
  }

  private buildDomainEvents(row: AchievementOutboxRow): AchievementDomainEvent[] {
    switch (row.eventType) {
      case 'achievement.awarded': {
        const payload = parseAchievementAwardedOutboxPayload(row.payload);
        const awardedAt = new Date(payload.timestamp);
        return [
          {
            eventType: 'achievement.awarded',
            userId: payload.userId,
            achievementType: payload.badgeCategory,
            badgeType: payload.badgeSlug,
            period: payload.period,
            rank: payload.rank,
            timestamp: awardedAt,
          },
          {
            eventType: 'badge.earned',
            userId: payload.userId,
            badgeType: payload.badgeSlug,
            awardedAt,
          },
        ];
      }

      case 'badge.revoked': {
        const payload = parseBadgeRevokedOutboxPayload(row.payload);
        return [
          {
            eventType: 'badge.revoked',
            userId: payload.userId,
            badgeId: payload.badgeId,
            badgeType: payload.badgeSlug,
            revokedAt: new Date(payload.revokedAt),
            reason: payload.reason,
            revokedBy: payload.revokedBy,
          },
        ];
      }

      case 'badge.restored': {
        const payload = parseBadgeRestoredOutboxPayload(row.payload);
        return [
          {
            eventType: 'badge.restored',
            userId: payload.userId,
            badgeId: payload.badgeId,
            badgeType: payload.badgeSlug,
            restoredAt: new Date(payload.restoredAt),
            restoredBy: payload.restoredBy,
          },
        ];
      }

      default:
        throw new Error(`Unsupported achievement outbox event type: ${String(row.eventType)}`);
    }
  }

  private async withOptionalLock(
    lockKey: string,
    lockTtlMs: number,
    job: string,
    work: () => Promise<void>,
  ): Promise<void> {
    if (!this.cache || !this.redisCircuit) {
      await work();
      return;
    }

    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey,
      lockTtlMs,
      job,
    });
    if (!lock.acquired) {
      return;
    }

    try {
      await work();
    } finally {
      await this.cache.releaseAdvisoryLock(lockKey, lock.token);
    }
  }
}
