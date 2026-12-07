import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { stampedeProtectedGetOrSet } from '@/common/cache/stampede-cache.util';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { HomeBundleResponseDto } from '../dto/response/home-bundle-response.dto';

export const HOME_CACHE_KEY = 'home:v1';
export const HOME_CACHE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class HomeCacheService {
  constructor(
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @InjectPinoLogger(HomeCacheService.name)
    private readonly logger: PinoLogger,
  ) {}

  async getOrSetBundle(
    fetcher: () => Promise<HomeBundleResponseDto>,
  ): Promise<HomeBundleResponseDto> {
    return stampedeProtectedGetOrSet<HomeBundleResponseDto>(
      this.cache,
      HOME_CACHE_KEY,
      HOME_CACHE_TTL_MS,
      fetcher,
    );
  }

  async invalidate(): Promise<void> {
    await this.cache.del(HOME_CACHE_KEY);
    this.logger.debug({ event: 'home_cache_invalidated' });
  }
}
