import type { PlanLimits, PlanTier } from './domain/types/vip.types';

export const VIP_CACHE_KEY_PREFIX = 'vip:v1:expiry:' as const;
export const VIP_CACHE_TTL_MS = 5 * 60_000;
export const VIP_CACHE_NULL_SENTINEL = 'none' as const;

export const MS_PER_DAY = 86_400_000;
export const VIP_RECENT_GRANTS_LIMIT = 20;

export const PLAN_LIMITS: Readonly<Record<PlanTier, PlanLimits>> = Object.freeze({
  free: Object.freeze({
    maxLiveRoomPlayers: 30,
    maxBookmarkCollections: 3,
    attemptHistoryWindowDays: 30,
    canPracticeMissedQuestions: false,
  }),
  vip: Object.freeze({
    maxLiveRoomPlayers: 100,
    maxBookmarkCollections: null,
    attemptHistoryWindowDays: null,
    canPracticeMissedQuestions: true,
  }),
});

export function isVipActiveAt(
  vipExpiresAt: string | Date | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!vipExpiresAt) return false;
  const expiryMs = vipExpiresAt instanceof Date ? vipExpiresAt.getTime() : Date.parse(vipExpiresAt);
  return Number.isFinite(expiryMs) && expiryMs > now.getTime();
}

export function computeVipDaysRemaining(
  vipExpiresAt: string | null,
  now: Date = new Date(),
): number {
  if (!vipExpiresAt) return 0;
  const diffMs = Date.parse(vipExpiresAt) - now.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return Math.ceil(diffMs / MS_PER_DAY);
}
