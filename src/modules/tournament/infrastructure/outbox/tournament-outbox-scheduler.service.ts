import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import { TournamentOutboxProcessorService } from './tournament-outbox-processor.service';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';

const OUTBOX_LOCK_KEY = 'tournament:outbox:lock';
const OUTBOX_LOCK_TTL_MS = 60_000;

@Injectable()
export class TournamentOutboxSchedulerService {
  constructor(
    private readonly tournamentOutboxProcessor: TournamentOutboxProcessorService,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly redisCircuit: RedisCircuitPort,
    @InjectPinoLogger(TournamentOutboxSchedulerService.name)
    private readonly logger: PinoLogger,
    @Optional() private readonly metrics?: MetricsRegistry,
  ) {}

  @Cron('*/15 * * * * *')
  async handleOutboxTick(): Promise<void> {
    const lockResult = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: OUTBOX_LOCK_KEY,
      lockTtlMs: OUTBOX_LOCK_TTL_MS,
      job: 'tournament-outbox-drain',
    });

    if (!lockResult.acquired) {
      this.logger.debug({
        event: 'tournament_outbox_skipped_lock_not_acquired',
        reason: lockResult.reason,
      });
      return;
    }

    const lockToken = lockResult.token;
    try {
      const summary = await this.tournamentOutboxProcessor.processPendingEvents();
      if (summary.processed > 0 || summary.failed > 0) {
        this.logger.info({
          event: 'tournament_outbox_tick',
          ...summary,
        });
      }
    } catch (error) {
      this.logger.error({
        event: 'tournament_outbox_tick_error',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      try {
        await this.cache.releaseAdvisoryLock(OUTBOX_LOCK_KEY, lockToken);
      } catch (releaseError) {
        this.logger.warn({
          event: 'tournament_outbox_lock_release_failed',
          message: releaseError instanceof Error ? releaseError.message : 'Unknown error',
        });
      }
    }
  }
}
