import { Inject, Injectable, Optional } from '@nestjs/common';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';

import { VIP_REPOSITORY_PORT } from '../domain/ports/vip-repository.port';
import {
  PLAN_LIMITS,
  VIP_CACHE_KEY_PREFIX,
  VIP_CACHE_NULL_SENTINEL,
  VIP_CACHE_TTL_MS,
  VIP_RECENT_GRANTS_LIMIT,
  computeVipDaysRemaining,
  isVipActiveAt,
} from '../vip.constants';

import type { CacheProvider } from '@/common/ports/cache.provider';
import type { VipRepositoryPort } from '../domain/ports/vip-repository.port';
import type { PlanTier, UserEntitlement, UserVipDetails } from '../domain/types/vip.types';

@Injectable()
export class EntitlementService {
  constructor(
    @Inject(VIP_REPOSITORY_PORT)
    private readonly vipRepository: VipRepositoryPort,
    @Optional()
    @Inject(CACHE_PROVIDER)
    private readonly cache?: CacheProvider,
  ) {}

  async getUserEntitlement(userId: string, now: Date = new Date()): Promise<UserEntitlement> {
    const vipExpiresAt = await this.resolveVipExpiry(userId);
    const isVip = isVipActiveAt(vipExpiresAt, now);
    const tier: PlanTier = isVip ? 'vip' : 'free';

    return {
      tier,
      isVip,
      vipExpiresAt: isVip ? vipExpiresAt : null,
      daysRemaining: isVip ? computeVipDaysRemaining(vipExpiresAt, now) : 0,
      limits: PLAN_LIMITS[tier],
    };
  }

  async isUserVip(userId: string, now: Date = new Date()): Promise<boolean> {
    const entitlement = await this.getUserEntitlement(userId, now);
    return entitlement.isVip;
  }

  async getMyVipDetails(userId: string, now: Date = new Date()): Promise<UserVipDetails> {
    const [entitlement, grants] = await Promise.all([
      this.getUserEntitlement(userId, now),
      this.vipRepository.listUserEntitlements(userId, VIP_RECENT_GRANTS_LIMIT),
    ]);

    return {
      ...entitlement,
      grants,
    };
  }

  async invalidateUserCache(userId: string): Promise<void> {
    if (!this.cache) return;
    try {
      await this.cache.del(this.cacheKey(userId));
    } catch {
      // Cache invalidation is best-effort; short TTL bounds staleness.
    }
  }

  private async resolveVipExpiry(userId: string): Promise<string | null> {
    const key = this.cacheKey(userId);
    if (this.cache) {
      try {
        const cached = await this.cache.get(key);
        if (cached === VIP_CACHE_NULL_SENTINEL) {
          return null;
        }
        if (cached) {
          return cached;
        }
      } catch {
        // Fail open to Postgres on Redis errors.
      }
    }

    const vipExpiresAt = await this.vipRepository.findUserVipExpiry(userId);

    if (this.cache) {
      try {
        await this.cache.set(key, vipExpiresAt ?? VIP_CACHE_NULL_SENTINEL, VIP_CACHE_TTL_MS);
      } catch {
        // Best-effort cache fill.
      }
    }

    return vipExpiresAt;
  }

  private cacheKey(userId: string): string {
    return `${VIP_CACHE_KEY_PREFIX}${userId}`;
  }
}
