export interface BadgeCacheEntry {
  badgeId: string;
  slug: string;
  name: string;
  type: string;
  category: string;
  isActive: boolean;
  isValid: boolean;
}

export interface RuleCacheEntry {
  ruleId: string;
  badgeId: string;
  ruleType: string;
  priority: number;
  config: Record<string, unknown>;
}

export interface AchievementCachePort {
  getBadges(): Promise<Record<string, BadgeCacheEntry>>;
  getRulesByEventType(eventType: string): Promise<RuleCacheEntry[]>;
  invalidateAllCaches(): Promise<void>;
  forceRefresh(): Promise<void>;
}

export const ACHIEVEMENT_CACHE_PORT: unique symbol = Symbol('ACHIEVEMENT_CACHE_PORT');
