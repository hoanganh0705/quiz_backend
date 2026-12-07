import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { stampedeProtectedGetOrSet } from '@/common/cache/stampede-cache.util';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RankedTagRow } from '../../domain/ports';

export const TAG_RANKING_CACHE_TTL_MS = 10 * 60 * 1000;
export const TAG_RANKING_CACHE_NAMESPACE = 'tag:ranking';

const VERSION_KEY = `${TAG_RANKING_CACHE_NAMESPACE}:version`;
const VERSION_TTL_SECONDS = 86_400;

@Injectable()
export class TagRankingCache {
  constructor(
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @InjectPinoLogger(TagRankingCache.name)
    private readonly logger: PinoLogger,
  ) {}

  async getOrSetPopular<T extends RankedTagRow[]>(
    limit: number,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const key = await this.buildKey('popular', limit);
    return stampedeProtectedGetOrSet(this.cache, key, TAG_RANKING_CACHE_TTL_MS, fetcher);
  }

  async getOrSetTrending<T extends RankedTagRow[]>(
    limit: number,
    fetcher: () => Promise<T>,
  ): Promise<T> {
    const key = await this.buildKey('trending', limit);
    return stampedeProtectedGetOrSet(this.cache, key, TAG_RANKING_CACHE_TTL_MS, fetcher);
  }

  async invalidateAll(): Promise<void> {
    await this.cache.incrementCounterWithInitialTtlSeconds(VERSION_KEY, VERSION_TTL_SECONDS);
    this.logger.debug({ event: 'tag_ranking_cache_invalidated' });
  }

  private async buildKey(kind: 'popular' | 'trending', limit: number): Promise<string> {
    const version = await this.getVersion();
    return `${TAG_RANKING_CACHE_NAMESPACE}:${kind}:${limit}:v${version}`;
  }

  private async getVersion(): Promise<number> {
    const version = await this.cache.get(VERSION_KEY);
    return Number(version ?? '0') || 0;
  }
}
