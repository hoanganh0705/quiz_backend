import type { badgeType } from '@/core/database/schema';

/**
 * Authoritative badge tier derived from the PostgreSQL `badge_type` enum.
 */
export type BadgeTier = (typeof badgeType.enumValues)[number];

/**
 * Authoritative kebab-case badge slugs aligned 1:1 with `badge.seed.ts`
 * and the `badges_slug_format` CHECK constraint (`^[a-z0-9]+(?:-[a-z0-9]+)*$`).
 */
export enum BadgeSlug {
  RANK_1 = 'rank-1',
  TOP_10 = 'rank-top-10',
  TOP_100 = 'rank-top-100',
  WEEKLY_TOP_10 = 'rank-weekly-top-10',
  STREAK_3 = 'streak-3',
  STREAK_7 = 'streak-7',
  STREAK_30 = 'streak-30',
}

export interface RankAchievementParams {
  userId: string;
  period: string;
  currentRank: number;
  previousRank: number | null;
  xp: number;
}
