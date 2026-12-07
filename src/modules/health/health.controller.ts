import { Controller, Get, HttpStatus, Inject, Optional, Res } from '@nestjs/common';
import { ApiOperation, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';

import { sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { RedisService } from '@/core/redis/redis.service';
import { STORAGE_PORT } from '@/core/storage';

import { Public } from '@/common/decorators/public.decorator';
import { ApiOkResource } from '@/common/swagger/api-ok';

import { HealthStatusDto } from './dto/health-status.dto';
import { HealthQueueProbe } from './health-queue-probe';
import { HealthPresenter } from './health.presenter';

import type { Response } from 'express';
import type { DrizzleDB } from '@/core/database/database.module';
import type { StoragePort } from '@/core/storage';
import type { HealthStatusValue, ProbeResultDto } from './dto/health-status.dto';

const HEALTH_PROBE_TIMEOUT_MS = 2_500;

class ProbeTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`${label} probe timed out after ${timeoutMs}ms`);
    this.name = 'ProbeTimeoutError';
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ProbeTimeoutError(label, timeoutMs)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

@Public()
@SkipThrottle()
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly redisService: RedisService,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    private readonly presenter: HealthPresenter,
    private readonly queueProbe: HealthQueueProbe,
    @Optional()
    @InjectPinoLogger(HealthController.name)
    private readonly logger?: PinoLogger,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Health check',
    description:
      'Verifies database, Redis, storage, and email-queue health. Returns `up` when every probe is healthy, `degraded` when any non-critical dependency is failing, and `down` when the database is unreachable. The HTTP status is `200` for `up`/`degraded` and `503` for `down`.',
  })
  @ApiOkResource(HealthStatusDto, {
    description: 'Health status (per-dependency breakdown)',
  })
  @ApiServiceUnavailableResponse({
    description: 'Database is down — the pod cannot serve any request safely',
    type: HealthStatusDto,
  })
  async check(@Res({ passthrough: true }) res: Response) {
    const [database, redis, storage, emailQueue, tournamentEventsQueue, redisCircuit] =
      await Promise.all([
        this.probeDb(),
        this.probeRedis(),
        this.probeStorage(),
        this.queueProbe.probeEmailQueue(),
        this.queueProbe.probeTournamentQueue(),
        Promise.resolve(this.redisService.getCircuitMetrics()),
      ]);

    const status = this.aggregateStatus({ database, redis, storage });
    const httpStatus = status === 'down' ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK;
    res.status(httpStatus);

    const payload: HealthStatusDto = {
      status,
      database,
      redis,
      storage,
      emailQueue,
      tournamentEventsQueue,
      redisCircuit: {
        state: redisCircuit.state,
        consecutiveFailures: redisCircuit.consecutiveFailures,
        shortCircuitedCount: redisCircuit.shortCircuitedCount,
      },
    };
    return this.presenter.check(payload);
  }

  private aggregateStatus(probes: {
    database: 'up' | 'down';
    redis: ProbeResultDto;
    storage: ProbeResultDto;
  }): HealthStatusValue {
    if (probes.database === 'down') return 'down';
    if (probes.redis.status !== 'up' || probes.storage.status !== 'up') return 'degraded';
    return 'up';
  }

  private async probeDb(): Promise<'up' | 'down'> {
    try {
      await withTimeout(this.db.execute(sql`SELECT 1`), HEALTH_PROBE_TIMEOUT_MS, 'database');
      return 'up';
    } catch (error) {
      this.logger?.warn({
        event: 'health_probe_database_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return 'down';
    }
  }

  private async probeRedis(): Promise<ProbeResultDto> {
    try {
      const reply = await withTimeout(this.redisService.ping(), HEALTH_PROBE_TIMEOUT_MS, 'redis');
      return reply === 'PONG' || typeof reply === 'string'
        ? { status: 'up', detail: null }
        : { status: 'degraded', detail: 'unexpected_reply' };
    } catch (error) {
      this.logger?.warn({
        event: 'health_probe_redis_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        status: 'down',
        detail: error instanceof ProbeTimeoutError ? 'timeout' : 'unavailable',
      };
    }
  }

  private async probeStorage(): Promise<ProbeResultDto> {
    try {
      await withTimeout(this.storage.ping(), HEALTH_PROBE_TIMEOUT_MS, 'storage');
      return { status: 'up', detail: null };
    } catch (error) {
      this.logger?.warn({
        event: 'health_probe_storage_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        status: 'down',
        detail: error instanceof ProbeTimeoutError ? 'timeout' : 'unavailable',
      };
    }
  }
}
