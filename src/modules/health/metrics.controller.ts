import { createHash, timingSafeEqual } from 'node:crypto';

import { Controller, Get, Header, Inject, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';

import { sql } from 'drizzle-orm';

import { DRIZZLE_READ } from '@/core/database/drizzle.constants';
import { METRICS_REGISTRY } from '@/core/observability/metrics.registry';
import { TRACING_PROVIDER, TracingProvider } from '@/core/observability/tracing.provider';
import { RedisService } from '@/core/redis/redis.service';

import { Public } from '@/common/decorators/public.decorator';
import { SkipResponseEnvelope } from '@/common/decorators/skip-response-envelope.decorator';

import { HealthQueueProbe } from './health-queue-probe';

import type { Request, Response } from 'express';
import type { DrizzleDB } from '@/core/database/database.module';
import type { MetricsRegistry } from '@/core/observability/metrics.registry';

const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';
const PROMETHEUS_TOKEN_HEADER = 'x-prometheus-token';

type OutboxLagRow = { lag: string };
type OutboxLagResult = { rows: OutboxLagRow[] };

const constantTimeEquals = (a: string, b: string): boolean => {
  const hashA = createHash('sha256').update(a).digest();
  const hashB = createHash('sha256').update(b).digest();
  return timingSafeEqual(hashA, hashB);
};

const readPrometheusToken = (req: Request): string | undefined => {
  const raw = req.headers[PROMETHEUS_TOKEN_HEADER];
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return undefined;
};

@Public()
@SkipThrottle()
@SkipResponseEnvelope()
@ApiExcludeController()
@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(METRICS_REGISTRY)
    private readonly metrics: MetricsRegistry,
    private readonly redisService: RedisService,
    @Inject(TRACING_PROVIDER)
    private readonly tracing: TracingProvider,
    private readonly queueProbe: HealthQueueProbe,
    @Inject(DRIZZLE_READ) private readonly db: DrizzleDB,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  @Header('Content-Type', METRICS_CONTENT_TYPE)
  async scrape(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<string> {
    const configuredToken = this.configService.get<string | null>('PROMETHEUS_SCRAPE_TOKEN');

    if (configuredToken && configuredToken.trim().length > 0) {
      const headerToken = readPrometheusToken(req);
      if (!headerToken || !constantTimeEquals(headerToken, configuredToken)) {
        throw new UnauthorizedException('Prometheus scrape token is missing or invalid');
      }
    }

    this.refreshCircuitGauge();
    this.refreshTracingGauge();
    await Promise.all([
      this.refreshQueueDepthGauge(),
      this.refreshOutboxLagGauge(),
      this.refreshOutboxDlqGauge(),
    ]);

    res.status(200);
    return this.metrics.render();
  }

  private refreshCircuitGauge(): void {
    const m = this.redisService.getCircuitMetrics();
    const state: 'closed' | 'open' | 'half_open' =
      typeof this.redisService.getCircuitState === 'function'
        ? this.redisService.getCircuitState()
        : m.state === 'half-open'
          ? 'half_open'
          : m.state;
    this.metrics.setRedisCircuitState(state);
    this.metrics.setRedisCircuitShortCircuits(m.shortCircuitedCount);
  }

  private async refreshQueueDepthGauge(): Promise<void> {
    try {
      if (typeof this.queueProbe.probeEmailQueueWithStatus === 'function') {
        const emailProbe = await this.queueProbe.probeEmailQueueWithStatus();
        this.metrics.setBullmqQueueDepth('email', emailProbe.ok ? emailProbe.depth : -1);
      } else {
        const emailProbe = await this.queueProbe.probeEmailQueue();
        this.metrics.setBullmqQueueDepth('email', emailProbe.depth);
      }
    } catch {
      this.metrics.setBullmqQueueDepth('email', -1);
    }

    if (typeof this.queueProbe.probeTournamentQueueWithStatus === 'function') {
      try {
        const tournamentProbe = await this.queueProbe.probeTournamentQueueWithStatus();
        if (tournamentProbe !== null) {
          this.metrics.setBullmqQueueDepth(
            'tournament-events',
            tournamentProbe.ok ? tournamentProbe.depth : -1,
          );
        }
      } catch {
        this.metrics.setBullmqQueueDepth('tournament-events', -1);
      }
    }
  }

  private refreshTracingGauge(): void {
    this.metrics.setTracingActiveSpans(this.tracing.getActiveSpanCount());
  }

  private async refreshOutboxLagGauge(): Promise<void> {
    try {
      const result = (await this.db.execute(sql`
        SELECT EXTRACT(EPOCH FROM (now() - MIN(created_at)))::text AS lag
        FROM outbox_events
        WHERE processed_at IS NULL
      `)) as unknown as OutboxLagResult;
      const lagSeconds = parseFloat(String(result.rows[0]?.lag ?? '0'));
      this.metrics.setOutboxLag(Number.isFinite(lagSeconds) ? lagSeconds : 0);
    } catch {
      this.metrics.setOutboxLag(0);
    }
  }

  private async refreshOutboxDlqGauge(): Promise<void> {
    try {
      const result = (await this.db.execute(sql`
        SELECT aggregate_type, COUNT(*)::int AS count
        FROM outbox_events
        WHERE processed_at IS NULL
          AND failed_at IS NOT NULL
          AND dlq_reason IS NOT NULL
        GROUP BY aggregate_type
      `)) as unknown as { rows: Array<{ aggregate_type: string; count: number }> };
      this.metrics.resetOutboxDlqCounts();
      for (const row of result.rows) {
        this.metrics.setOutboxDlqCount(row.aggregate_type, row.count);
      }
    } catch {
      // best-effort — non-zero DLQ counts will just be absent from the scrape
    }
  }
}
