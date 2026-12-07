import { Inject } from '@nestjs/common';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';

import type { CacheProvider } from '@/common/ports/cache.provider';

export const DEFAULT_STAMPEDE_LOCK_TTL_MS = 5_000;
export const DEFAULT_STAMPEDE_RETRY_DELAY_MS = 50;
export const DEFAULT_STAMPEDE_MAX_RETRIES = 10;

export const stampedeProtectedGetOrSet = async <T>(
  cache: CacheProvider,
  key: string,
  ttlMs: number,
  fetcher: () => Promise<T>,
  lockTtlMs: number = DEFAULT_STAMPEDE_LOCK_TTL_MS,
  retryDelayMs: number = DEFAULT_STAMPEDE_RETRY_DELAY_MS,
  maxRetries: number = DEFAULT_STAMPEDE_MAX_RETRIES,
): Promise<T> => {
  return cache.getOrSetWithStampedeProtection(
    key,
    ttlMs,
    fetcher,
    lockTtlMs,
    retryDelayMs,
    maxRetries,
  );
};

export const CACHE_INJECT = () => Inject(CACHE_PROVIDER);
