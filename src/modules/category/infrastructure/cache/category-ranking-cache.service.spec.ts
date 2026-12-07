import { CategoryRankingCache } from './category-ranking-cache.service';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RankedCategoryRow } from '../../domain/ports';

class InMemoryCache {
  readonly store = new Map<string, string>();
  private now = 0;
  private readonly ttlByKey = new Map<string, number>();

  setNow(t: number): void {
    this.now = t;
  }

  async get(key: string): Promise<string | null> {
    const ttl = this.ttlByKey.get(key);
    if (ttl !== undefined && this.now >= ttl) {
      this.store.delete(key);
      this.ttlByKey.delete(key);
      return null;
    }
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.store.set(key, value);
    this.ttlByKey.set(key, this.now + ttlMs);
  }

  async incrementCounterWithInitialTtlSeconds(key: string, ttlSeconds: number): Promise<number> {
    const current = Number((await this.get(key)) ?? '0') || 0;
    const next = current + 1;
    await this.set(key, String(next), ttlSeconds * 1000);
    return next;
  }

  async getOrSetWithStampedeProtection<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.get(key);
    if (cached !== null) {
      return JSON.parse(cached) as T;
    }
    const value = await fetcher();
    await this.set(key, JSON.stringify(value), ttlMs);
    return value;
  }

  async del(key: string): Promise<boolean> {
    const existed = this.store.delete(key);
    this.ttlByKey.delete(key);
    return existed;
  }
}

describe('CategoryRankingCache', () => {
  let cache: InMemoryCache;
  let service: CategoryRankingCache;

  const popularData = [
    {
      categoryId: 'c1',
      name: 'Popular Cat',
      slug: 'popular-cat',
      description: null,
      imageUrl: null,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
      rank: 1,
      totalScore: '0',
      totalAttempts: '0',
    },
  ] satisfies RankedCategoryRow[];
  const trendingData = [
    {
      categoryId: 'c2',
      name: 'Trending Cat',
      slug: 'trending-cat',
      description: null,
      imageUrl: null,
      createdAt: '2024-01-01T00:00:00.000Z',
      updatedAt: '2024-01-01T00:00:00.000Z',
      rank: 1,
      totalScore: '0',
      totalAttempts: '0',
    },
  ] satisfies RankedCategoryRow[];

  beforeEach(() => {
    cache = new InMemoryCache();
    service = new CategoryRankingCache(
      cache as unknown as CacheProvider,
      {
        warn: () => undefined,
        info: () => undefined,
        error: () => undefined,
        debug: () => undefined,
      } as never,
    );
  });

  describe('getOrSetPopular', () => {
    it('caches and returns popular categories keyed by limit', async () => {
      cache.setNow(0);

      const fetcher = jest.fn().mockResolvedValue(popularData);
      const result = await service.getOrSetPopular(10, fetcher);

      expect(result).toStrictEqual(popularData);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.store.has('category:ranking:popular:10:v0')).toBe(true);
    });

    it('separates cached entries for different limits', async () => {
      cache.setNow(0);

      const fetcher10 = jest.fn().mockResolvedValue(popularData);
      const fetcher20 = jest.fn().mockResolvedValue([...popularData, ...trendingData]);

      const r10 = await service.getOrSetPopular(10, fetcher10);
      const r20 = await service.getOrSetPopular(20, fetcher20);

      expect(fetcher10).toHaveBeenCalledTimes(1);
      expect(fetcher20).toHaveBeenCalledTimes(1);
      expect(r10).toHaveLength(1);
      expect(r20).toHaveLength(2);
    });

    it('returns cached result on subsequent calls with the same limit', async () => {
      cache.setNow(0);

      const fetcher = jest.fn().mockResolvedValue(popularData);
      await service.getOrSetPopular(10, fetcher);

      const secondFetcher = jest.fn();
      const cached = await service.getOrSetPopular(10, secondFetcher);

      expect(secondFetcher).not.toHaveBeenCalled();
      expect(cached).toStrictEqual(popularData);
    });

    it('expires after TTL', async () => {
      cache.setNow(0);

      await service.getOrSetPopular(10, async () => popularData);
      cache.setNow(11 * 60 * 1000);

      const fetcher = jest.fn().mockResolvedValue([
        {
          categoryId: 'c3',
          name: 'New Cat',
          slug: 'new-cat',
          description: null,
          imageUrl: null,
          createdAt: '2024-01-01T00:00:00.000Z',
          updatedAt: '2024-01-01T00:00:00.000Z',
          rank: 1,
          totalScore: '0',
          totalAttempts: '0',
        },
      ] satisfies RankedCategoryRow[]);
      const result = await service.getOrSetPopular(10, fetcher);

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(result).not.toBe(popularData);
    });
  });

  describe('getOrSetTrending', () => {
    it('caches and returns trending categories', async () => {
      cache.setNow(0);

      const fetcher = jest.fn().mockResolvedValue(trendingData);
      const result = await service.getOrSetTrending(10, fetcher);

      expect(result).toStrictEqual(trendingData);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.store.has('category:ranking:trending:10:v0')).toBe(true);
    });

    it('returns cached result on subsequent calls', async () => {
      cache.setNow(0);

      const fetcher = jest.fn().mockResolvedValue(trendingData);
      await service.getOrSetTrending(10, fetcher);

      const secondFetcher = jest.fn();
      const cached = await service.getOrSetTrending(10, secondFetcher);

      expect(secondFetcher).not.toHaveBeenCalled();
      expect(cached).toStrictEqual(trendingData);
    });
  });

  describe('invalidateAll', () => {
    it('bumps version so both popular and trending caches refetch across all limits', async () => {
      cache.setNow(0);
      await service.getOrSetPopular(10, async () => popularData);
      await service.getOrSetTrending(20, async () => trendingData);

      await service.invalidateAll();

      const popularFetcher = jest.fn().mockResolvedValue(popularData);
      const trendingFetcher = jest.fn().mockResolvedValue(trendingData);

      await service.getOrSetPopular(10, popularFetcher);
      await service.getOrSetTrending(20, trendingFetcher);

      expect(popularFetcher).toHaveBeenCalledTimes(1);
      expect(trendingFetcher).toHaveBeenCalledTimes(1);
      expect(cache.store.has('category:ranking:popular:10:v1')).toBe(true);
      expect(cache.store.has('category:ranking:trending:20:v1')).toBe(true);
    });
  });
});
