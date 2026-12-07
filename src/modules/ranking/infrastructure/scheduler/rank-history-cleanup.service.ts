import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import type { DrizzleDB } from '@/core/database/database.module';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';

/** Retention periods in days for each period type. */
const RETENTION_DAYS = Object.freeze({
  daily: 90,
  weekly: 365,
  monthly: 730,
  all_time: 90,
} as const);

/** Lock TTL for cleanup job (15 minutes). */
const CLEANUP_LOCK_TTL_MS = 15 * 60 * 1000;

/** Batch size for deletion to avoid long-running transactions. */
const DELETE_BATCH_SIZE = 10_000;

@Injectable()
export class RankHistoryCleanupService {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: DrizzleDB,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit: RedisCircuitPort,
    @InjectPinoLogger(RankHistoryCleanupService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly metrics?: MetricsRegistry,
  ) {}

  @Cron('0 3 * * 0')
  async handleRankHistoryCleanup(): Promise<void> {
    const lockKey = 'ranking:cron:history-cleanup';
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey,
      lockTtlMs: CLEANUP_LOCK_TTL_MS,
      job: 'ranking-history-cleanup',
    });

    if (!lockResult.acquired) {
      this.logger.debug({
        event: 'rank_history_cleanup_skipped_lock_held',
        reason: lockResult.reason,
      });
      return;
    }

    const lockToken = lockResult.token;
    try {
      this.logger.info({ event: 'rank_history_cleanup_started' });
      const results = await this.runCleanup();
      this.logger.info({
        event: 'rank_history_cleanup_completed',
        ...results,
      });
    } catch (error) {
      this.logger.error({
        event: 'rank_history_cleanup_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      try {
        await this.cache.releaseAdvisoryLock(lockKey, lockToken);
      } catch (releaseError) {
        this.logger.warn({
          event: 'rank_history_cleanup_lock_release_failed',
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        });
      }
    }
  }

  /**
   * Runs the cleanup process for all period types.
   * Uses batch deletion to avoid long-running transactions.
   */
  private async runCleanup(): Promise<{
    dailyDeleted: number;
    weeklyDeleted: number;
    monthlyDeleted: number;
    allTimeDeleted: number;
    totalDeleted: number;
  }> {
    const results = {
      dailyDeleted: 0,
      weeklyDeleted: 0,
      monthlyDeleted: 0,
      allTimeDeleted: 0,
    };

    // Calculate cutoff dates
    const now = new Date();
    const dailyCutoff = this.subtractDays(now, RETENTION_DAYS.daily);
    const weeklyCutoff = this.subtractDays(now, RETENTION_DAYS.weekly);
    const monthlyCutoff = this.subtractDays(now, RETENTION_DAYS.monthly);
    const allTimeCutoff = this.subtractDays(now, RETENTION_DAYS.all_time);

    // Delete daily records older than retention period
    results.dailyDeleted = await this.deleteOldRecords('daily', dailyCutoff);

    // Delete weekly records older than retention period
    results.weeklyDeleted = await this.deleteOldRecords('weekly', weeklyCutoff);

    // Delete monthly records older than retention period
    results.monthlyDeleted = await this.deleteOldRecords('monthly', monthlyCutoff);

    // Delete all-time records older than retention period
    results.allTimeDeleted = await this.deleteOldRecords('all_time', allTimeCutoff);

    return {
      ...results,
      totalDeleted:
        results.dailyDeleted +
        results.weeklyDeleted +
        results.monthlyDeleted +
        results.allTimeDeleted,
    };
  }

  /**
   * Deletes records for a specific period older than the cutoff date.
   * Uses batch deletion to avoid long-running transactions.
   */
  private async deleteOldRecords(period: string, cutoffDate: Date): Promise<number> {
    let totalDeleted = 0;
    let deletedThisBatch: number;

    const cutoffIso = cutoffDate.toISOString();
    do {
      const result = (await this.db.execute(sql`
        WITH batch AS (
          SELECT history_id
          FROM rank_history
          WHERE period = ${period}
            AND snapshot_date < ${cutoffIso}::timestamptz
          LIMIT ${DELETE_BATCH_SIZE}
        )
        DELETE FROM rank_history
        USING batch
        WHERE rank_history.history_id = batch.history_id
      `)) as unknown as { rowCount?: number | null };

      deletedThisBatch = result.rowCount ?? 0;
      totalDeleted += deletedThisBatch;

      if (deletedThisBatch > 0) {
        this.logger.debug({
          event: 'rank_history_batch_deleted',
          period,
          batchSize: deletedThisBatch,
          totalDeleted,
        });
      }
    } while (deletedThisBatch === DELETE_BATCH_SIZE);

    return totalDeleted;
  }

  /**
   * Utility to subtract days from a date.
   */
  private subtractDays(date: Date, days: number): Date {
    const result = new Date(date);
    result.setDate(result.getDate() - days);
    return result;
  }

  /**
   * Manual trigger for rank history cleanup.
   * Useful for running cleanup on-demand or after migrations.
   */
  async triggerCleanup(): Promise<{
    dailyDeleted: number;
    weeklyDeleted: number;
    monthlyDeleted: number;
    allTimeDeleted: number;
    totalDeleted: number;
  }> {
    this.logger.info({ event: 'rank_history_cleanup_manual_trigger' });
    return this.runCleanup();
  }

  /**
   * Returns the current retention settings.
   * Useful for monitoring and admin interfaces.
   */
  getRetentionPolicy(): Record<string, { retentionDays: number; description: string }> {
    return {
      daily: {
        retentionDays: RETENTION_DAYS.daily,
        description: 'Daily snapshots retained for 90 days',
      },
      weekly: {
        retentionDays: RETENTION_DAYS.weekly,
        description: 'Weekly snapshots retained for 365 days',
      },
      monthly: {
        retentionDays: RETENTION_DAYS.monthly,
        description: 'Monthly snapshots retained for 730 days (2 years)',
      },
      all_time: {
        retentionDays: RETENTION_DAYS.all_time,
        description: 'All-time snapshots retained for 90 days',
      },
    };
  }
}
