import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';

import { AuditLogService } from './audit-log.service';

const AUDIT_CLEANUP_LOCK_KEY = 'common:cron:audit_log_cleanup';
const AUDIT_CLEANUP_LOCK_TTL_MS = 2 * 60 * 1000;
const AUDIT_CLEANUP_JOB = 'common-audit-log-cleanup';

@Injectable()
export class AuditLogCleanupScheduler implements OnModuleDestroy {
  private isShuttingDown = false;

  constructor(
    private readonly auditLogService: AuditLogService,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit: RedisCircuitPort,
    @Optional()
    private readonly metrics: MetricsRegistry | undefined,
    @InjectPinoLogger(AuditLogCleanupScheduler.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeExpiredAuditLogs(): Promise<number> {
    if (this.isShuttingDown) {
      return 0;
    }

    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: AUDIT_CLEANUP_LOCK_KEY,
      lockTtlMs: AUDIT_CLEANUP_LOCK_TTL_MS,
      job: AUDIT_CLEANUP_JOB,
    });
    if (!lock.acquired) {
      this.logger.debug({
        event: 'audit_log_cleanup_skipped_lock_held',
        reason: lock.reason,
      });
      return 0;
    }

    try {
      const purgedCount = await this.auditLogService.purgeExpired();
      if (purgedCount > 0) {
        this.logger.info({
          event: 'audit_logs_purged',
          purgedCount,
        });
      }
      return purgedCount;
    } catch (error) {
      this.logger.error({
        event: 'audit_log_cleanup_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return 0;
    } finally {
      await this.cache.releaseAdvisoryLock(AUDIT_CLEANUP_LOCK_KEY, lock.token);
    }
  }
}
