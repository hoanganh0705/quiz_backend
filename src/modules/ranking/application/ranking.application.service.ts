/**
 * Ranking Application Service
 *
 * Orchestrates ranking operations and exposes admin use cases.
 * Scheduler logic lives in `infrastructure/scheduler/RankingSchedulerService`.
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { RANKING_REPOSITORY_PORT } from '../domain/ports/ranking-repository.port';
import { PeriodResetService, RankCalculationService } from '../domain/services';
import { RankingPeriod } from '../domain/types/ranking.types';
import { RANKING_CRON_JOBS } from '../infrastructure/scheduler/ranking-scheduler.service';

import type { RankingRepositoryPort } from '../domain/ports/ranking-repository.port';
import type { ConsistencyReport } from '../domain/types/ranking.types';

function computeNextDailyConsistencyRun(now: Date): Date {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 4, 0, 0, 0),
  );
  if (next.getTime() <= now.getTime()) {
    next.setUTCDate(next.getUTCDate() + 1);
  }
  return next;
}

@Injectable()
export class RankingApplicationService {
  constructor(
    private readonly rankCalculationService: RankCalculationService,
    private readonly periodResetService: PeriodResetService,
    @Inject(RANKING_REPOSITORY_PORT)
    private readonly rankingRepository: RankingRepositoryPort,
    @InjectPinoLogger(RankingApplicationService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly schedulerRegistry?: SchedulerRegistry,
  ) {}

  /**
   * Trigger an immediate rank recalculation.
   * Use sparingly - prefer the scheduled process.
   */
  async triggerImmediateRecalculation(period?: RankingPeriod): Promise<void> {
    this.logger.info({
      event: 'immediate_recalculation_triggered',
      period: period ?? 'all',
    });

    if (period) {
      await this.rankCalculationService.calculateAllRanks(period);
    } else {
      await this.rankCalculationService.calculateAllRanks(RankingPeriod.ALL_TIME);
      await this.rankCalculationService.calculateAllRanks(RankingPeriod.WEEKLY);
      await this.rankCalculationService.calculateAllRanks(RankingPeriod.MONTHLY);
      await this.rankCalculationService.calculateAllRanks(RankingPeriod.DAILY);
    }
  }

  /**
   * Returns the current operational status of the ranking system.
   */
  async getStatus(now: Date = new Date()): Promise<{
    dirtyQueueSize: number;
    schedulerRunning: boolean;
    nextConsistencyCheck: string;
    nextPeriodReset: {
      weekly: string;
      monthly: string;
      daily: string;
    };
  }> {
    const dirtyQueueSize = await this.rankingRepository.countDirtyUsers();

    const schedulerRunning = this.isRankingSchedulerActive();
    const nextConsistencyCheck = this.resolveNextConsistencyCheck(now).toISOString();

    const nextWeekly = this.periodResetService.getNextResetTime(RankingPeriod.WEEKLY, now);
    const nextMonthly = this.periodResetService.getNextResetTime(RankingPeriod.MONTHLY, now);
    const nextDaily = this.periodResetService.getNextResetTime(RankingPeriod.DAILY, now);

    return {
      dirtyQueueSize,
      schedulerRunning,
      nextConsistencyCheck,
      nextPeriodReset: {
        weekly: nextWeekly.toISOString(),
        monthly: nextMonthly.toISOString(),
        daily: nextDaily.toISOString(),
      },
    };
  }

  /**
   * Triggers an immediate consistency check and returns the report.
   * Exposed for admin monitoring.
   */
  async triggerConsistencyCheck(): Promise<ConsistencyReport> {
    this.logger.info({ event: 'consistency_check_admin_triggered' });
    return this.rankCalculationService.performConsistencyCheck();
  }

  private isRankingSchedulerActive(): boolean {
    if (!this.schedulerRegistry) {
      return false;
    }

    try {
      if (!this.schedulerRegistry.doesExist('cron', RANKING_CRON_JOBS.DIRTY_RANKINGS)) {
        return false;
      }
      const job = this.schedulerRegistry.getCronJob(RANKING_CRON_JOBS.DIRTY_RANKINGS);
      return Boolean((job as { running?: boolean }).running);
    } catch {
      return false;
    }
  }

  private resolveNextConsistencyCheck(now: Date): Date {
    if (this.schedulerRegistry) {
      try {
        if (this.schedulerRegistry.doesExist('cron', RANKING_CRON_JOBS.CONSISTENCY_CHECK)) {
          const job = this.schedulerRegistry.getCronJob(RANKING_CRON_JOBS.CONSISTENCY_CHECK);
          const next = job.nextDate();
          const asDate =
            typeof (next as { toJSDate?: () => Date }).toJSDate === 'function'
              ? (next as { toJSDate: () => Date }).toJSDate()
              : new Date(String(next));
          if (!Number.isNaN(asDate.getTime())) {
            return asDate;
          }
        }
      } catch {
        // Fall through to deterministic schedule calculation
      }
    }

    return computeNextDailyConsistencyRun(now);
  }
}
