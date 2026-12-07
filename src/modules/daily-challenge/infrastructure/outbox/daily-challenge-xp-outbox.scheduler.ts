import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import { DailyChallengeXpOutboxProcessorService } from './daily-challenge-xp-outbox-processor.service';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';

const OUTBOX_LOCK_KEY = 'daily-challenge-xp:outbox:lock';
const OUTBOX_LOCK_TTL_MS = 60_000;
const OUTBOX_JOB = 'daily-challenge-xp-outbox';

@Injectable()
export class DailyChallengeXpOutboxSchedulerService {
  constructor(
    private readonly processor: DailyChallengeXpOutboxProcessorService,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly redisCircuit: RedisCircuitPort,
    @Optional() private readonly metrics: MetricsRegistry | undefined,
    @InjectPinoLogger(DailyChallengeXpOutboxSchedulerService.name)
    private readonly logger: PinoLogger,
  ) {}

  @Cron('*/15 * * * * *')
  async handleOutboxTick(): Promise<void> {
    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: OUTBOX_LOCK_KEY,
      lockTtlMs: OUTBOX_LOCK_TTL_MS,
      job: OUTBOX_JOB,
    });
    if (!lock.acquired) {
      return;
    }

    try {
      const summary = await this.processor.processPendingEvents();
      if (summary.processed > 0 || summary.failed > 0) {
        this.logger.info({
          event: 'daily_challenge_xp_outbox_tick',
          ...summary,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'daily_challenge_xp_outbox_tick_error',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      await this.cache.releaseAdvisoryLock(OUTBOX_LOCK_KEY, lock.token);
    }
  }
}
