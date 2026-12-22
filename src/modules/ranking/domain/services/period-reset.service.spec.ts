import type { PinoLogger } from 'nestjs-pino';
import { PeriodResetService } from './period-reset.service';
import { RankingPeriod } from '../types/ranking.types';
import { PeriodResetError } from '../errors/ranking-domain.errors';
import type { RankingRepositoryPort } from '../ports/ranking-repository.port';
import type { RankingDomainEventBusPort } from '../ports/ranking-event-bus.port';
import type { RankingCacheVersionService } from './ranking-cache-version.service';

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

function makeEventBus(): RankingDomainEventBusPort {
  return {
    emitPeriodResetInitiated: jest.fn(),
    emitPeriodResetCompleted: jest.fn(),
  } as unknown as RankingDomainEventBusPort;
}

function makeCacheVersion(): RankingCacheVersionService {
  return {
    bumpVersion: jest.fn().mockResolvedValue(undefined),
  } as unknown as RankingCacheVersionService;
}

describe('PeriodResetService', () => {
  it('forwards { force: true } on forceReset and returns usersAffected', async () => {
    const resetPeriod = jest.fn().mockResolvedValue(7);
    const repo = { resetPeriod } as unknown as RankingRepositoryPort;
    const cacheVersion = makeCacheVersion();
    const service = new PeriodResetService(repo, makeEventBus(), makeLogger(), cacheVersion);

    const now = new Date('2026-12-16T10:00:00.000Z');
    const result = await service.forceReset(RankingPeriod.WEEKLY, now);

    expect(resetPeriod).toHaveBeenCalledWith(RankingPeriod.WEEKLY, now, { force: true });
    expect(cacheVersion.bumpVersion).toHaveBeenCalledWith(RankingPeriod.WEEKLY);
    expect(result.usersAffected).toBe(7);
  });

  it('wraps repository rejection for all_time reset in PeriodResetError instead of silently succeeding', async () => {
    const resetPeriod = jest.fn().mockRejectedValue(new Error('All-time rankings cannot be reset'));
    const repo = { resetPeriod } as unknown as RankingRepositoryPort;
    const service = new PeriodResetService(repo, makeEventBus(), makeLogger(), makeCacheVersion());

    await expect(
      service.forceReset(RankingPeriod.ALL_TIME, new Date('2026-12-16T10:00:00.000Z')),
    ).rejects.toBeInstanceOf(PeriodResetError);
  });
});
