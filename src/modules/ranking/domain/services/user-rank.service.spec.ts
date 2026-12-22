import type { PinoLogger } from 'nestjs-pino';
import { UserRankService } from './user-rank.service';
import type { RankingRepositoryPort } from '../ports/ranking-repository.port';
import type { PeriodResetService } from './period-reset.service';
import type { CacheProvider } from '@/common/ports/cache.provider';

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

function makeCache(): CacheProvider {
  return {
    getOrSet: jest.fn(async <T>(_key: string, _ttl: number, fetcher: () => Promise<T>) =>
      fetcher(),
    ),
  } as unknown as CacheProvider;
}

function makePeriodReset(): PeriodResetService {
  return {} as unknown as PeriodResetService;
}

describe('UserRankService', () => {
  it('suppresses peak ranks and active badge when allTimeXp is 0 even if stale columns exist', async () => {
    const recentIso = new Date().toISOString();
    const repository = {
      getUserRanking: jest.fn().mockResolvedValue({
        userId: 'admin-1',
        allTimeXp: 0,
        weeklyXp: 0,
        monthlyXp: 0,
        dailyXp: 0,
        allTimeRank: 4,
        weeklyRank: 4,
        monthlyRank: 4,
        dailyRank: 4,
        peakDailyRank: 4,
        peakDailyRankAchievedAt: recentIso,
        peakWeeklyRank: 4,
        peakWeeklyRankAchievedAt: recentIso,
        peakMonthlyRank: 4,
        peakMonthlyRankAchievedAt: recentIso,
        peakAllTimeRank: 4,
        peakAllTimeRankAchievedAt: recentIso,
        lastActivityAt: recentIso,
      }),
      getUserRank: jest.fn(),
      getTotalParticipants: jest.fn(),
      getNextRankXp: jest.fn(),
    } as unknown as RankingRepositoryPort;

    const service = new UserRankService(repository, makePeriodReset(), makeCache(), makeLogger());
    const result = await service.getUserRank('admin-1');

    expect(result.global).toEqual({
      weekly: null,
      monthly: null,
      allTime: null,
    });
    expect(result.peakRanks).toEqual({
      daily: null,
      weekly: null,
      monthly: null,
      allTime: null,
    });
    expect(result.badges).toEqual({
      isNew: true,
      isRisingStar: false,
      isActive: false,
    });
  });

  it('returns peak ranks and active badge for a ranked user with positive allTimeXp', async () => {
    const recentIso = new Date().toISOString();
    const repository = {
      getUserRanking: jest.fn().mockResolvedValue({
        userId: 'player-1',
        allTimeXp: 480,
        weeklyXp: 480,
        monthlyXp: 480,
        dailyXp: 180,
        allTimeRank: 2,
        weeklyRank: 2,
        monthlyRank: 2,
        dailyRank: 2,
        peakDailyRank: 2,
        peakDailyRankAchievedAt: recentIso,
        peakWeeklyRank: 2,
        peakWeeklyRankAchievedAt: recentIso,
        peakMonthlyRank: 2,
        peakMonthlyRankAchievedAt: recentIso,
        peakAllTimeRank: 2,
        peakAllTimeRankAchievedAt: recentIso,
        lastActivityAt: recentIso,
      }),
      getUserRank: jest.fn().mockResolvedValue(2),
      getTotalParticipants: jest.fn().mockResolvedValue(10),
      getNextRankXp: jest.fn().mockResolvedValue(1270),
    } as unknown as RankingRepositoryPort;

    const service = new UserRankService(repository, makePeriodReset(), makeCache(), makeLogger());
    const result = await service.getUserRank('player-1');

    expect(result.global.allTime?.rank).toBe(2);
    expect(result.global.allTime?.xp).toBe(480);
    expect(result.peakRanks.allTime).toEqual({ rank: 2, achievedAt: recentIso });
    expect(result.badges).toEqual({
      isNew: false,
      isRisingStar: false,
      isActive: true,
    });
  });

  it('computes real rank trend and isRisingStar badge from latest snapshots', async () => {
    const recentIso = new Date().toISOString();
    const repository = {
      getUserRanking: jest.fn().mockResolvedValue({
        userId: 'climber-1',
        allTimeXp: 900,
        weeklyXp: 400,
        monthlyXp: 600,
        dailyXp: 150,
        allTimeRank: 2,
        weeklyRank: 2,
        monthlyRank: 2,
        dailyRank: 2,
        peakDailyRank: 2,
        peakDailyRankAchievedAt: recentIso,
        peakWeeklyRank: 2,
        peakWeeklyRankAchievedAt: recentIso,
        peakMonthlyRank: 2,
        peakMonthlyRankAchievedAt: recentIso,
        peakAllTimeRank: 2,
        peakAllTimeRankAchievedAt: recentIso,
        lastActivityAt: recentIso,
      }),
      getUserRank: jest.fn().mockResolvedValue(2),
      getTotalParticipants: jest.fn().mockResolvedValue(20),
      getNextRankXp: jest.fn().mockResolvedValue(1200),
      getLatestRankSnapshots: jest.fn().mockResolvedValue({
        current: { rank: 2, snapshotDate: recentIso },
        previous: { rank: 7, snapshotDate: recentIso },
      }),
    } as unknown as RankingRepositoryPort;

    const service = new UserRankService(repository, makePeriodReset(), makeCache(), makeLogger());
    const result = await service.getUserRank('climber-1');

    expect(result.global.weekly?.trend).toBe('up');
    expect(result.global.weekly?.trendAmount).toBe(5);
    expect(result.badges.isRisingStar).toBe(true);
  });
});
