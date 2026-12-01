import { sql, type Column, type SQL } from 'drizzle-orm';

/**
 * Projects the effective active daily streak from cached `(current_streak, last_streak_day)` columns.
 *
 * Returns `0` whenever `last_streak_day` is null or older than yesterday (UTC), ensuring
 * missed days immediately expire the displayed streak without mutating `last_streak_day`
 * needed for `updateStreakCache()` delta calculations.
 */
export function activeCurrentStreakSql<TStreak extends Column, TDay extends Column>(
  currentStreakColumn: TStreak,
  lastStreakDayColumn: TDay,
): SQL<number> {
  return sql<number>`CASE
    WHEN ${lastStreakDayColumn} IS NOT NULL
      AND ${lastStreakDayColumn} >= (NOW() AT TIME ZONE 'UTC')::date - INTERVAL '1 day'
    THEN ${currentStreakColumn}
    ELSE 0
  END`;
}
