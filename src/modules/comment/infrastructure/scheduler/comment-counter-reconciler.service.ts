import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';

import {
  COMMENT_REPOSITORY_PORT,
  type CommentRepositoryPort,
} from '../../domain/ports/comment-repository.port';

const RECONCILE_LOCK_KEY = 'comment:cron:counter_reconcile';
const RECONCILE_LOCK_TTL_MS = 5 * 60 * 1000;
const RECONCILE_JOB_NAME = 'comment-counter-reconciler';

@Injectable()
export class CommentCounterReconcilerService implements OnModuleDestroy {
  private isShuttingDown = false;

  constructor(
    @Inject(COMMENT_REPOSITORY_PORT)
    private readonly repo: CommentRepositoryPort,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit: RedisCircuitPort,
    @Optional()
    private readonly metrics: MetricsRegistry | undefined,
    @InjectPinoLogger(CommentCounterReconcilerService.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  @Cron('30 3 * * *')
  async reconcileCommentCounters(): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }

    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: RECONCILE_LOCK_KEY,
      lockTtlMs: RECONCILE_LOCK_TTL_MS,
      job: RECONCILE_JOB_NAME,
    });
    if (!lockResult.acquired) {
      this.logger.debug({
        event: 'comment_counts_reconcile_skipped_lock_held',
        reason: lockResult.reason,
      });
      return;
    }

    this.logger.info({ event: 'comment_counts_reconcile_start' });
    try {
      const result = await this.repo.reconcileCounters();
      this.logger.info({
        event: 'comment_counts_reconcile_complete',
        commentsUpdated: result.comments,
        repliesUpdated: result.replies,
      });
    } catch (error) {
      this.logger.error({
        event: 'comment_counts_reconcile_failed',
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      await this.cache.releaseAdvisoryLock(RECONCILE_LOCK_KEY, lockResult.token);
    }
  }
}
