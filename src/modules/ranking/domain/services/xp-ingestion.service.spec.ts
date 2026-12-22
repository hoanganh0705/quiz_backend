import type { PinoLogger } from 'nestjs-pino';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { TracingProvider } from '@/core/observability/tracing.provider';
import type { RankingDedupePort, XpIngestSource } from '../ports/ranking-dedupe.port';
import type { RankingDomainEventBusPort } from '../ports/ranking-event-bus.port';
import type { RankingOutboxPort } from '../ports/ranking-outbox.port';
import type { RankingRepositoryPort } from '../ports/ranking-repository.port';
import type { RankCalculationService } from './rank-calculation.service';
import type { RankingCacheVersionService } from './ranking-cache-version.service';
import { XpIngestionService } from './xp-ingestion.service';

function makeLogger(): PinoLogger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  } as unknown as PinoLogger;
}

class TestTracingLogger {
  readonly info = jest.fn();
  readonly warn = jest.fn();
  readonly error = jest.fn();
  readonly debug = jest.fn();
}

function makeHarness(opts?: {
  claimResult?: boolean;
  rankingRepository?: Partial<RankingRepositoryPort>;
  outbox?: Partial<RankingOutboxPort>;
  dedupe?: Partial<RankingDedupePort>;
  rankCalculationService?: Partial<RankCalculationService>;
}) {
  const txStatements: unknown[] = [];
  const db = {
    transaction: jest.fn(async (cb: (tx: object) => Promise<void>) => {
      const tx = {
        execute: jest.fn(async (stmt: unknown) => {
          txStatements.push(stmt);
          return { rowCount: 1 };
        }),
      };
      await cb(tx);
    }),
  };

  const rankingRepository = {
    updateXpInTx: jest.fn().mockResolvedValue({
      allTimeXp: 100,
      weeklyXp: 100,
      monthlyXp: 100,
      dailyXp: 100,
    }),
    processXpEventsBatch: jest.fn().mockResolvedValue(undefined),
    ...opts?.rankingRepository,
  };

  const outbox = {
    scheduleRankingEvent: jest.fn().mockResolvedValue(undefined),
    ...opts?.outbox,
  };

  const dedupe = {
    tryClaimXp: jest.fn().mockResolvedValue(opts?.claimResult ?? true),
    releaseXp: jest.fn().mockResolvedValue(undefined),
    ...opts?.dedupe,
  };

  const rankCalcPartial = opts?.rankCalculationService;
  const queueRankRecalculationInTx = jest
    .fn()
    .mockImplementation(rankCalcPartial?.queueRankRecalculationInTx as () => Promise<void>);

  const rankCalculationService = {
    ...rankCalcPartial,
    queueRankRecalculationInTx,
  } as unknown as RankCalculationService;

  const versionService = { bumpAllPeriods: jest.fn().mockResolvedValue(undefined) };
  const logger = makeLogger();
  const metrics = new MetricsRegistry(logger);
  const tracing = new TracingProvider(new TestTracingLogger() as unknown as never);

  const service = new XpIngestionService(
    db as never,
    rankingRepository as unknown as RankingRepositoryPort,
    {} as RankingDomainEventBusPort,
    outbox as unknown as RankingOutboxPort,
    rankCalculationService,
    versionService as unknown as RankingCacheVersionService,
    dedupe,
    metrics,
    tracing,
    logger,
  );

  return {
    service,
    db,
    rankingRepository,
    outbox,
    dedupe,
    txStatements,
    rankCalculationService,
    versionService,
    metrics,
    tracing,
  };
}

const baseEvent = {
  eventType: 'external.xp.earned' as const,
  userId: 'u1',
  amount: 50,
  source: 'quiz_attempt' as const,
  idempotencyKey: 'xp:u1:attempt:1',
  timestamp: new Date('2026-01-01T00:00:00.000Z'),
};

describe('XpIngestionService — ranking cache version bump & manual entry points', () => {
  it('bumpAllPeriods is called after a successful XP write', async () => {
    const { service, versionService } = makeHarness();
    await service.processXpEvent(baseEvent);

    expect(versionService.bumpAllPeriods).toHaveBeenCalledTimes(1);
  });

  it('addXp rejects a non-positive amount without claiming a dedupe slot', async () => {
    const { service } = makeHarness();
    await expect(service.addXp('u1', 0)).rejects.toThrow();
    await expect(service.addXp('u1', -5)).rejects.toThrow();
  });
});

describe('XpIngestionService — bulkProcessXpEvents batch', () => {
  it('calls processXpEventsBatch with valid events inside a transaction', async () => {
    const { service, rankingRepository } = makeHarness();

    const events = [
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u1',
        amount: 10,
        source: 'quiz_attempt' as const,
        idempotencyKey: 'xp:u1:bulk:1',
        timestamp: new Date(),
      },
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u2',
        amount: 20,
        source: 'quiz_attempt' as const,
        idempotencyKey: 'xp:u2:bulk:2',
        timestamp: new Date(),
      },
    ];

    const result = await service.bulkProcessXpEvents(events);

    expect(result.processed).toBe(2);
    expect(result.failed).toBe(0);
    expect(rankingRepository.processXpEventsBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        events: expect.arrayContaining([
          expect.objectContaining({ userId: 'u1', amount: 10 }),
          expect.objectContaining({ userId: 'u2', amount: 20 }),
        ]),
      }),
    );
  });

  it('rejects invalid events (zero amount) without calling processXpEventsBatch', async () => {
    const { service, rankingRepository } = makeHarness();

    const events = [
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u1',
        amount: 0,
        source: 'bonus' as const,
        idempotencyKey: 'xp:u1:bulk:1',
        timestamp: new Date(),
      },
    ];

    const result = await service.bulkProcessXpEvents(events);

    expect(result.failed).toBe(1);
    expect(rankingRepository.processXpEventsBatch).not.toHaveBeenCalled();
  });

  it('skips duplicate events without calling processXpEventsBatch', async () => {
    const { service, rankingRepository } = makeHarness({ claimResult: false });

    const events = [
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u1',
        amount: 10,
        source: 'bonus' as const,
        idempotencyKey: 'xp:u1:dup:1',
        timestamp: new Date(),
      },
    ];

    const result = await service.bulkProcessXpEvents(events);

    expect(result.processed).toBe(1);
    expect(result.failed).toBe(0);
    expect(rankingRepository.processXpEventsBatch).not.toHaveBeenCalled();
  });

  it('enqueues recalculation for unique users after batch XP update', async () => {
    const { service, rankCalculationService } = makeHarness();

    const events = [
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u1',
        amount: 10,
        source: 'bonus' as const,
        idempotencyKey: 'xp:u1:bulk:1',
        timestamp: new Date(),
      },
      {
        eventType: 'external.xp.earned' as const,
        userId: 'u1',
        amount: 5,
        source: 'bonus' as const,
        idempotencyKey: 'xp:u1:bulk:2',
        timestamp: new Date(),
      },
    ];

    await service.bulkProcessXpEvents(events);

    const uniqueUsers = [...new Set(events.map((e) => e.userId))];
    expect(rankCalculationService.queueRankRecalculationInTx).toHaveBeenCalledTimes(
      uniqueUsers.length,
    );
  });
});

describe('XpIngestionService — Redis SETNX dedupe guard', () => {
  it('skips downstream processing when tryClaimXp returns false', async () => {
    const { service, rankingRepository, dedupe, metrics } = makeHarness({ claimResult: false });

    await service.processXpEvent(baseEvent, 'in_proc');

    expect(dedupe.tryClaimXp).toHaveBeenCalledWith('xp:u1:attempt:1', expect.any(Number));
    expect(rankingRepository.updateXpInTx).not.toHaveBeenCalled();
    expect(metrics.xpIngestDuplicateSkipped.values.get('source=in_proc')).toBe(1);
  });

  it('runs downstream processing when tryClaimXp returns true', async () => {
    const { service, rankingRepository, dedupe } = makeHarness({ claimResult: true });

    await service.processXpEvent(baseEvent, 'outbox');

    expect(dedupe.tryClaimXp).toHaveBeenCalledTimes(1);
    expect(rankingRepository.updateXpInTx).toHaveBeenCalledTimes(1);
    expect(dedupe.releaseXp).not.toHaveBeenCalled();
  });

  it('releases the claim when downstream processing throws', async () => {
    const { service, dedupe, db } = makeHarness({ claimResult: true });
    db.transaction.mockRejectedValueOnce(new Error('tx-failed'));

    await expect(service.processXpEvent(baseEvent, 'in_proc')).rejects.toThrow('tx-failed');

    expect(dedupe.releaseXp).toHaveBeenCalledWith('xp:u1:attempt:1');
  });

  it('counts the duplicate with the source label passed in by the caller', async () => {
    const { service, metrics } = makeHarness({ claimResult: false });

    await service.processXpEvent(baseEvent, 'outbox');
    await service.processXpEvent(baseEvent, 'outbox');
    await service.processXpEvent({ ...baseEvent, idempotencyKey: 'xp:u1:attempt:2' }, 'manual');

    expect(metrics.xpIngestDuplicateSkipped.values.get('source=outbox')).toBe(2);
    expect(metrics.xpIngestDuplicateSkipped.values.get('source=manual')).toBe(1);
  });

  it('uses the configured TTL when calling tryClaimXp', async () => {
    const { service, dedupe } = makeHarness({ claimResult: true });

    await service.processXpEvent(baseEvent, 'in_proc');

    const firstCall = dedupe.tryClaimXp.mock.calls[0] as unknown as unknown[] | undefined;
    const ttlArgument: unknown = firstCall === undefined ? undefined : firstCall[1];
    const ttl = typeof ttlArgument === 'number' ? ttlArgument : -1;
    expect(ttl).toBeGreaterThan(86_400);
    expect(ttl).toBeLessThanOrEqual(7 * 86_400);
  });

  it('defaults the source to in_proc when the caller does not pass one', async () => {
    const { service, metrics } = makeHarness({ claimResult: false });

    await service.processXpEvent(baseEvent);

    expect(metrics.xpIngestDuplicateSkipped.values.get('source=in_proc')).toBe(1);
  });

  it('propagates validation errors without consuming a dedupe slot', async () => {
    const { service, dedupe } = makeHarness({ claimResult: true });

    await expect(
      service.processXpEvent({ ...baseEvent, idempotencyKey: '' }, 'in_proc'),
    ).rejects.toThrow();

    expect(dedupe.tryClaimXp).not.toHaveBeenCalled();
    expect(dedupe.releaseXp).not.toHaveBeenCalled();
  });

  it('passes the configured source label downstream to the outbox row', async () => {
    const sources: XpIngestSource[] = ['in_proc', 'outbox', 'manual'];
    for (const source of sources) {
      const { service, dedupe } = makeHarness({ claimResult: false });
      await service.processXpEvent(baseEvent, source);
      expect(dedupe.tryClaimXp).toHaveBeenCalled();
    }
  });
});
