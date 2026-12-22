import type { PinoLogger } from 'nestjs-pino';
import type { CacheProvider } from '@/common/ports/cache.provider';
import { LeaderboardPeriodEnum, RankingPeriodEnum } from '../../dto/request/leaderboard-query.dto';
import type { LeaderboardRow, RankingRepositoryPort } from '../ports/ranking-repository.port';
import { RankingPeriod } from '../types/ranking.types';
import { LeaderboardService } from './leaderboard.service';
import type { PeriodResetService } from './period-reset.service';
import { RankingCacheVersionService } from './ranking-cache-version.service';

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

function makePassThroughCache(): CacheProvider {
  return {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
    getOrSet: jest.fn().mockImplementation((_key, _ttl, fn) => fn()),
    getOrSetWithStampedeProtection: jest.fn().mockImplementation((_key, _ttl, fn) => fn()),
    rpushJson: jest.fn(),
    lpopJson: jest.fn(),
    lrangeJson: jest.fn(),
    trimList: jest.fn(),
    expire: jest.fn(),
    zaddByScore: jest.fn(),
    zrangeByScore: jest.fn(),
    zrem: jest.fn(),
    unlinkByPattern: jest.fn(),
    getDel: jest.fn(),
    acquireAdvisoryLock: jest.fn(),
    releaseAdvisoryLock: jest.fn(),
    incrementWindowCounter: jest.fn(),
    incrementCounterWithInitialTtlSeconds: jest.fn(),
    setIfNotExistsWithTtlSeconds: jest.fn(),
    listLength: jest.fn(),
    pipelineDeadLetterPush: jest.fn(),
  } as unknown as CacheProvider;
}

interface Store {
  store: Map<string, string>;
  getOrSetWithStampedeProtection: jest.Mock;
  get: jest.Mock;
  set: jest.Mock;
  del: jest.Mock;
}

function makeStore(): Store {
  const store = new Map<string, string>();
  return {
    store,
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    del: jest.fn(async (key: string) => {
      const existed = store.has(key);
      store.delete(key);
      return existed;
    }),
    getOrSetWithStampedeProtection: jest.fn(
      async <T>(key: string, _ttlMs: number, fetcher: () => Promise<T>): Promise<T> => {
        const cached = store.get(key);
        if (cached !== undefined) {
          return JSON.parse(cached) as T;
        }
        const value = await fetcher();
        store.set(key, JSON.stringify(value));
        return value;
      },
    ),
  };
}

function makePeriodReset(): PeriodResetService {
  return {
    getNextResetTime: jest.fn().mockReturnValue(new Date('2030-01-01T00:00:00.000Z')),
  } as unknown as PeriodResetService;
}

function makeVersionService(initialVersion = 0): {
  service: RankingCacheVersionService;
  bumpVersion: jest.Mock;
} {
  let version = initialVersion;
  const bumpVersion = jest.fn(async () => {
    version += 1;
  });
  const service = {
    getVersion: jest.fn(async () => version),
    bumpVersion,
    bumpAllPeriods: jest.fn(async () => {
      version += 1;
    }),
    versionKeyFor: jest.fn((period: RankingPeriod) => `ranking:version:${period}`),
  } as unknown as RankingCacheVersionService;
  return { service, bumpVersion };
}

describe('LeaderboardService.getGlobalLeaderboardCursor', () => {
  it('returns the first page via getLeaderboardCursorFirstPage when no cursor is supplied', async () => {
    const rows: LeaderboardRow[] = [
      {
        userId: '11111111-1111-7111-8111-111111111111',
        displayName: 'Alice',
        username: 'alice',
        avatarUrl: null,
        xp: 1000,
        rank: 1,
        denseRank: 1,
      },
    ];

    const repository: Pick<
      RankingRepositoryPort,
      'getLeaderboardCursorFirstPage' | 'getLeaderboardKeyset' | 'getTotalParticipants'
    > = {
      getLeaderboardCursorFirstPage: jest.fn().mockResolvedValue(rows),
      getLeaderboardKeyset: jest.fn(),
      getTotalParticipants: jest.fn().mockResolvedValue(1),
    };

    const service = new LeaderboardService(
      repository as RankingRepositoryPort,
      makePassThroughCache(),
      makePeriodReset(),
      makeVersionService().service,
      makeLogger(),
    );

    const result = await service.getGlobalLeaderboardCursor({
      period: LeaderboardPeriodEnum.ALL_TIME,
      limit: 2,
      cursorXp: null,
      cursorCreatedAt: null,
      cursorUserId: null,
    });

    expect(repository.getLeaderboardCursorFirstPage).toHaveBeenCalledWith({
      period: RankingPeriod.ALL_TIME,
      limit: 2,
    });
    expect(repository.getLeaderboardKeyset).not.toHaveBeenCalled();
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].rank).toBe(1);
    expect(result.entries[0].isTied).toBe(false);
    expect(result.pagination.hasMore).toBe(false);
  });

  it('returns a non-empty cursor on the next page when the page is full', async () => {
    const rows: LeaderboardRow[] = [
      {
        userId: '11111111-1111-7111-8111-111111111111',
        displayName: 'Alice',
        username: 'alice',
        avatarUrl: null,
        xp: 1000,
        rank: 1,
        denseRank: 1,
      },
      {
        userId: '22222222-2222-7222-8222-222222222222',
        displayName: 'Bob',
        username: 'bob',
        avatarUrl: null,
        xp: 900,
        rank: 2,
        denseRank: 2,
      },
    ];

    const repository: Pick<
      RankingRepositoryPort,
      'getLeaderboardCursorFirstPage' | 'getLeaderboardKeyset' | 'getTotalParticipants'
    > = {
      getLeaderboardCursorFirstPage: jest.fn(),
      getLeaderboardKeyset: jest.fn().mockResolvedValue(rows),
      getTotalParticipants: jest.fn().mockResolvedValue(5000),
    };

    const service = new LeaderboardService(
      repository as RankingRepositoryPort,
      makePassThroughCache(),
      makePeriodReset(),
      makeVersionService().service,
      makeLogger(),
    );

    const result = await service.getGlobalLeaderboardCursor({
      period: LeaderboardPeriodEnum.WEEKLY,
      limit: 2,
      cursorXp: 1100,
      cursorCreatedAt: '2026-05-01T00:00:00.000Z',
      cursorUserId: '33333333-3333-7333-8333-333333333333',
    });

    expect(repository.getLeaderboardKeyset).toHaveBeenCalledWith({
      period: RankingPeriod.WEEKLY,
      limit: 2,
      cursorXp: 1100,
      cursorCreatedAt: '2026-05-01T00:00:00.000Z',
      cursorUserId: '33333333-3333-7333-8333-333333333333',
    });
    expect(repository.getLeaderboardCursorFirstPage).not.toHaveBeenCalled();
    expect(result.pagination.hasMore).toBe(true);
    expect(result.pagination.cursor).toEqual({
      xp: 900,
      createdAt: expect.any(String),
      userId: '22222222-2222-7222-8222-222222222222',
    });
  });

  it('returns hasMore=false when the page is not full', async () => {
    const rows: LeaderboardRow[] = [
      {
        userId: '11111111-1111-7111-8111-111111111111',
        displayName: 'Alice',
        username: 'alice',
        avatarUrl: null,
        xp: 1000,
        rank: 1,
        denseRank: 1,
      },
    ];

    const repository: Pick<
      RankingRepositoryPort,
      'getLeaderboardCursorFirstPage' | 'getLeaderboardKeyset' | 'getTotalParticipants'
    > = {
      getLeaderboardCursorFirstPage: jest.fn(),
      getLeaderboardKeyset: jest.fn().mockResolvedValue(rows),
      getTotalParticipants: jest.fn().mockResolvedValue(1),
    };

    const service = new LeaderboardService(
      repository as RankingRepositoryPort,
      makePassThroughCache(),
      makePeriodReset(),
      makeVersionService().service,
      makeLogger(),
    );

    const result = await service.getGlobalLeaderboardCursor({
      period: LeaderboardPeriodEnum.MONTHLY,
      limit: 10,
      cursorXp: 2000,
      cursorCreatedAt: '2026-04-01T00:00:00.000Z',
      cursorUserId: '99999999-9999-7999-8999-999999999999',
    });

    expect(result.pagination.hasMore).toBe(false);
    expect(result.pagination.cursor).toBeUndefined();
  });

  it('flags isTied=true for adjacent rows with identical xp', async () => {
    const rows: LeaderboardRow[] = [
      {
        userId: '11111111-1111-7111-8111-111111111111',
        displayName: 'Alice',
        username: 'alice',
        avatarUrl: null,
        xp: 1000,
        rank: 1,
        denseRank: 1,
      },
      {
        userId: '22222222-2222-7222-8222-222222222222',
        displayName: 'Bob',
        username: 'bob',
        avatarUrl: null,
        xp: 1000,
        rank: 1,
        denseRank: 1,
      },
    ];

    const repository: Pick<
      RankingRepositoryPort,
      'getLeaderboardCursorFirstPage' | 'getLeaderboardKeyset' | 'getTotalParticipants'
    > = {
      getLeaderboardCursorFirstPage: jest.fn().mockResolvedValue(rows),
      getLeaderboardKeyset: jest.fn(),
      getTotalParticipants: jest.fn().mockResolvedValue(2),
    };

    const service = new LeaderboardService(
      repository as RankingRepositoryPort,
      makePassThroughCache(),
      makePeriodReset(),
      makeVersionService().service,
      makeLogger(),
    );

    const result = await service.getGlobalLeaderboardCursor({
      period: LeaderboardPeriodEnum.ALL_TIME,
      limit: 10,
      cursorXp: null,
      cursorCreatedAt: null,
      cursorUserId: null,
    });

    expect(result.entries[0].isTied).toBe(true);
    expect(result.entries[1].isTied).toBe(true);
  });
});

describe('LeaderboardService.getUserPosition — cache hit / miss / version bump', () => {
  function makePositionRepository(
    overrides: Partial<RankingRepositoryPort> = {},
  ): RankingRepositoryPort {
    return {
      getUserRanking: jest.fn(async (userId: string) =>
        userId === 'u1'
          ? {
              userId: 'u1',
              allTimeXp: 1234,
              weeklyXp: 100,
              monthlyXp: 250,
              allTimeRank: 5,
              weeklyRank: 2,
              monthlyRank: 1,
            }
          : null,
      ),
      getUserRank: jest.fn(async (_userId: string, period: string) => {
        if (period === 'all_time') return 5;
        if (period === 'weekly') return 2;
        if (period === 'monthly') return 1;
        return null;
      }),
      getLatestRankSnapshots: jest.fn(async () => []),
      getTotalParticipants: jest.fn(async () => 100),
      getNextRankXp: jest.fn(async (_period: string, rank: number) => rank * 1000),
      ...overrides,
    } as unknown as RankingRepositoryPort;
  }

  function makePositionService(repo: RankingRepositoryPort, store: Store, version = 0) {
    return new LeaderboardService(
      repo,
      store as unknown as CacheProvider,
      makePeriodReset(),
      makeVersionService(version).service,
      makeLogger(),
    );
  }

  it('cache miss → ranking repo → cache write with versioned key', async () => {
    const repo = makePositionRepository();
    const store = makeStore();
    const service = makePositionService(repo, store, 3);

    const result = await service.getUserPosition('u1', LeaderboardPeriodEnum.ALL_TIME);

    expect(result).not.toBeNull();
    expect(result?.rank).toBe(5);
    expect(result?.xp).toBe(1234);

    const keys = Array.from(store.store.keys());
    expect(keys).toContain('pos:u1:all_time:v3');
    expect(JSON.parse(store.store.get('pos:u1:all_time:v3') as string)).toMatchObject({
      rank: 5,
      xp: 1234,
    });
    expect(repo.getUserRanking).toHaveBeenCalledWith('u1');
    expect(repo.getUserRank).toHaveBeenCalledWith('u1', 'all_time');
  });

  it('cache hit → returns the previously written value without re-querying the repository', async () => {
    const repo = makePositionRepository();
    const store = makeStore();
    store.store.set(
      'pos:u1:all_time:v3',
      JSON.stringify({
        rank: 9,
        denseRank: 9,
        percentile: 91,
        percentileLabel: 'Top 10%',
        xp: 500,
        xpToNextRank: 1500,
        nextRankXp: 2000,
        trend: 'SAME',
        trendAmount: null,
      }),
    );
    const service = makePositionService(repo, store, 3);

    const result = await service.getUserPosition('u1', LeaderboardPeriodEnum.ALL_TIME);

    expect(result?.rank).toBe(9);
    expect(result?.xp).toBe(500);
    expect(repo.getUserRanking).not.toHaveBeenCalled();
    expect(repo.getUserRank).not.toHaveBeenCalled();
  });

  it('version bump invalidates by switching to a new key (bypass stale cache)', async () => {
    const repo = makePositionRepository();
    const store = makeStore();
    store.store.set(
      'pos:u1:all_time:v3',
      JSON.stringify({
        rank: 9,
        denseRank: 9,
        percentile: 91,
        percentileLabel: 'Top 10%',
        xp: 500,
        xpToNextRank: 1500,
        nextRankXp: 2000,
        trend: 'SAME',
        trendAmount: null,
      }),
    );

    const beforeBump = makePositionService(repo, store, 3);
    const first = await beforeBump.getUserPosition('u1', LeaderboardPeriodEnum.ALL_TIME);
    expect(first?.rank).toBe(9);

    const service = makePositionService(repo, store, 4);

    const second = await service.getUserPosition('u1', LeaderboardPeriodEnum.ALL_TIME);

    expect(second?.rank).toBe(5);
    expect(store.store.has('pos:u1:all_time:v4')).toBe(true);
    expect(repo.getUserRanking).toHaveBeenCalledTimes(1);
  });

  it('returns undefined for a user without ranking data and caches the miss', async () => {
    const repo = makePositionRepository();
    const store = makeStore();
    const service = makePositionService(repo, store, 0);

    const result = await service.getUserPosition('unknown-user', RankingPeriodEnum.DAILY);

    expect(result).toBeUndefined();
    const keys = Array.from(store.store.keys());
    const dailyKey = keys.find((k) => k.startsWith('pos:unknown-user:daily:'));
    expect(dailyKey).toBeDefined();
    expect(JSON.parse(store.store.get(dailyKey as string) as string)).toBeNull();
  });

  it('uses the configured USER_RANK_CACHE_TTL stampede protection TTL', async () => {
    const repo = makePositionRepository();
    const store = makeStore();
    const service = makePositionService(repo, store, 0);

    await service.getUserPosition('u1', LeaderboardPeriodEnum.WEEKLY);

    expect(store.getOrSetWithStampedeProtection).toHaveBeenCalledWith(
      expect.stringContaining('pos:u1:weekly:'),
      10_000,
      expect.any(Function),
    );
  });
});

describe('LeaderboardService — versioned cache keys', () => {
  it('embeds the current version in the leaderboard cache key', async () => {
    const { service: versionService } = makeVersionService(3);
    const repository = {
      getLeaderboard: jest.fn().mockResolvedValue([]),
      getTotalParticipants: jest.fn().mockResolvedValue(0),
    } as unknown as RankingRepositoryPort;

    const cache = makePassThroughCache();
    const service = new LeaderboardService(
      repository,
      cache,
      makePeriodReset(),
      versionService,
      makeLogger(),
    );

    await service.getGlobalLeaderboard({
      period: LeaderboardPeriodEnum.WEEKLY,
      limit: 20,
      offset: 0,
    });

    expect(cache.getOrSetWithStampedeProtection).toHaveBeenCalledWith(
      'lb:weekly:20:0:v3',
      expect.any(Number),
      expect.any(Function),
    );
  });

  it('a version bump causes the next read to fetch fresh', async () => {
    const { service: versionService, bumpVersion } = makeVersionService(0);
    const repository = {
      getLeaderboard: jest.fn().mockResolvedValue([]),
      getTotalParticipants: jest.fn().mockResolvedValue(0),
    } as unknown as RankingRepositoryPort;

    const cache = makePassThroughCache();
    const service = new LeaderboardService(
      repository,
      cache,
      makePeriodReset(),
      versionService,
      makeLogger(),
    );

    await service.getGlobalLeaderboard({
      period: LeaderboardPeriodEnum.WEEKLY,
      limit: 20,
      offset: 0,
    });

    const allCallsAfterFirst = (cache.getOrSetWithStampedeProtection as jest.Mock).mock.calls;
    expect(allCallsAfterFirst.some(([key]: [string]) => key === 'lb:weekly:20:0:v0')).toBe(true);

    await bumpVersion();

    await service.getGlobalLeaderboard({
      period: LeaderboardPeriodEnum.WEEKLY,
      limit: 20,
      offset: 0,
    });

    const allCallsAfterSecond = (cache.getOrSetWithStampedeProtection as jest.Mock).mock.calls;
    expect(allCallsAfterSecond.some(([key]: [string]) => key === 'lb:weekly:20:0:v1')).toBe(true);
  });

  it('embeds the version in the total participants key', async () => {
    const { service: versionService } = makeVersionService(5);
    const repository = {
      getLeaderboardCursorFirstPage: jest.fn().mockResolvedValue([]),
      getTotalParticipants: jest.fn().mockResolvedValue(0),
    } as unknown as RankingRepositoryPort;

    const cache = makePassThroughCache();
    const service = new LeaderboardService(
      repository,
      cache,
      makePeriodReset(),
      versionService,
      makeLogger(),
    );

    await service.getGlobalLeaderboardCursor({
      period: LeaderboardPeriodEnum.MONTHLY,
      limit: 10,
      cursorXp: null,
      cursorCreatedAt: null,
      cursorUserId: null,
    });

    expect(cache.getOrSetWithStampedeProtection).toHaveBeenCalledWith(
      'total:monthly:v5',
      expect.any(Number),
      expect.any(Function),
    );
  });

  it('falls back to version 0 when the cache lookup fails', async () => {
    const versionService = {
      getVersion: jest.fn().mockResolvedValue(0),
      bumpVersion: jest.fn(),
      bumpAllPeriods: jest.fn(),
      versionKeyFor: jest.fn(),
    } as unknown as RankingCacheVersionService;
    const repository = {
      getLeaderboard: jest.fn().mockResolvedValue([]),
      getTotalParticipants: jest.fn().mockResolvedValue(0),
    } as unknown as RankingRepositoryPort;

    const cache = makePassThroughCache();
    const service = new LeaderboardService(
      repository,
      cache,
      makePeriodReset(),
      versionService,
      makeLogger(),
    );

    await expect(
      service.getGlobalLeaderboard({
        period: LeaderboardPeriodEnum.ALL_TIME,
        limit: 10,
        offset: 0,
      }),
    ).resolves.toBeDefined();
    expect(cache.getOrSetWithStampedeProtection).toHaveBeenCalledWith(
      'lb:all_time:10:0:v0',
      expect.any(Number),
      expect.any(Function),
    );
  });
});

describe('RankingCacheVersionService', () => {
  it('reads stored versions, falls back to 0 on missing/error, and bumps via single Lua call', async () => {
    const cache = makePassThroughCache();
    (cache.get as jest.Mock).mockResolvedValueOnce(null);
    const service = new RankingCacheVersionService(cache, makeLogger());

    expect(service.versionKeyFor(RankingPeriod.WEEKLY)).toBe('ranking:version:weekly');
    await expect(service.getVersion(RankingPeriod.WEEKLY)).resolves.toBe(0);

    (cache.get as jest.Mock).mockResolvedValueOnce('12');
    await expect(service.getVersion(RankingPeriod.WEEKLY)).resolves.toBe(12);

    (cache.get as jest.Mock).mockRejectedValueOnce(new Error('redis down'));
    await expect(service.getVersion(RankingPeriod.WEEKLY)).resolves.toBe(0);

    (cache.incrementCounterWithInitialTtlSeconds as jest.Mock).mockResolvedValueOnce(8);
    await service.bumpVersion(RankingPeriod.WEEKLY);
    expect(cache.incrementCounterWithInitialTtlSeconds).toHaveBeenCalledWith(
      'ranking:version:weekly',
      expect.any(Number),
    );

    (cache.incrementCounterWithInitialTtlSeconds as jest.Mock).mockRejectedValueOnce(
      new Error('redis down'),
    );
    await expect(service.bumpVersion(RankingPeriod.WEEKLY)).resolves.toBeUndefined();

    (cache.incrementCounterWithInitialTtlSeconds as jest.Mock).mockClear();
    (cache.incrementCounterWithInitialTtlSeconds as jest.Mock).mockResolvedValue(1);
    await service.bumpAllPeriods();
    expect(cache.incrementCounterWithInitialTtlSeconds).toHaveBeenCalledTimes(4);
  });
});
