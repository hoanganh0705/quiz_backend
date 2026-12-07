import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';

import { InstanceService } from '../../domain/instance.service';
import { QUIZ_INSTANCE_REPOSITORY_PORT, type QuizInstanceRepositoryPort } from '../../domain/ports';

const INSTANCE_COUNTDOWN_LOCK_KEY = 'instance:cron:countdown';
const INSTANCE_COUNTDOWN_LOCK_TTL_MS = 5_000;
const INSTANCE_COUNTDOWN_JOB = 'instance-countdown';

@Injectable()
export class InstanceCountdownSchedulerService implements OnModuleDestroy {
  static readonly TICK_BATCH_SIZE = 50;

  private isShuttingDown = false;
  private isTickRunning = false;

  static get CRON_EXPRESSION(): string {
    return process.env['INSTANCE_COUNTDOWN_CRON_OVERRIDE']?.trim() || CronExpression.EVERY_SECOND;
  }

  constructor(
    private readonly instanceService: InstanceService,
    @Inject(QUIZ_INSTANCE_REPOSITORY_PORT)
    private readonly instanceRepository: QuizInstanceRepositoryPort,
    @InjectPinoLogger(InstanceCountdownSchedulerService.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(CACHE_PROVIDER)
    private readonly cache?: CacheProvider,
    @Optional()
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit?: RedisCircuitPort,
    @Optional()
    private readonly metrics?: MetricsRegistry,
  ) {}

  private static readonly PARALLELISM = 10;

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  @Cron(InstanceCountdownSchedulerService.CRON_EXPRESSION)
  async handleDueCountdowns(): Promise<void> {
    if (this.isShuttingDown || this.isTickRunning) {
      return;
    }

    this.isTickRunning = true;
    let lockToken: string | undefined;

    try {
      if (this.cache && this.redisCircuit) {
        const lock = await acquireSchedulerLockOrRecordSkip({
          cache: this.cache,
          circuit: this.redisCircuit,
          metrics: this.metrics,
          lockKey: INSTANCE_COUNTDOWN_LOCK_KEY,
          lockTtlMs: INSTANCE_COUNTDOWN_LOCK_TTL_MS,
          job: INSTANCE_COUNTDOWN_JOB,
        });
        if (!lock.acquired) {
          return;
        }
        lockToken = lock.token;
      }

      const cutoffIso = new Date(Date.now() - InstanceService.COUNTDOWN_DURATION_MS).toISOString();

      let due: ReadonlyArray<{
        instanceId: string;
        version: number;
        countdownStartedAt: string;
      }>;
      try {
        due = await this.instanceRepository.findDueCountdowns({
          nowIso: cutoffIso,
          limit: InstanceCountdownSchedulerService.TICK_BATCH_SIZE,
        });
      } catch (error) {
        this.logger.error({
          event: 'instance_countdown_scheduler_query_failed',
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      if (due.length === 0) {
        return;
      }

      this.logger.debug({
        event: 'instance_countdown_scheduler_due_rows',
        count: due.length,
      });

      for (let i = 0; i < due.length; i += InstanceCountdownSchedulerService.PARALLELISM) {
        const chunk = due.slice(i, i + InstanceCountdownSchedulerService.PARALLELISM);
        await Promise.allSettled(chunk.map((row) => this.runCountdown(row)));
      }
    } finally {
      if (this.cache && lockToken) {
        await this.cache.releaseAdvisoryLock(INSTANCE_COUNTDOWN_LOCK_KEY, lockToken);
      }
      this.isTickRunning = false;
    }
  }

  private async runCountdown(row: {
    instanceId: string;
    version: number;
    countdownStartedAt: string;
  }): Promise<void> {
    try {
      const result = await this.instanceService.completeCountdownByScheduler({
        instanceId: row.instanceId,
        expectedVersion: row.version,
      });
      if (!result.completed) {
        this.logger.debug({
          event: 'instance_countdown_scheduler_skipped',
          instanceId: row.instanceId,
          reason: result.reason,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'instance_countdown_scheduler_complete_failed',
        instanceId: row.instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
