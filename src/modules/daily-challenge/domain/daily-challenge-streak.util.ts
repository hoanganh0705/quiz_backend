const UTC_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const STREAK_FREEZE_MILESTONES = [3, 7, 14] as const;
export type StreakFreezeMilestone = (typeof STREAK_FREEZE_MILESTONES)[number];
export const MAX_STREAK_FREEZES = 3;

/**
 * Shifts a `YYYY-MM-DD` UTC calendar date string by `deltaDays`.
 */
export function shiftUtcDate(dateStr: string, deltaDays: number): string {
  const match = UTC_DATE_RE.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid UTC date format: ${dateStr}`);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

function normalizeDateSet(dates: readonly string[]): Set<string> {
  const normalized = new Set<string>();
  for (const rawDate of dates) {
    const candidate = rawDate.slice(0, 10);
    if (UTC_DATE_RE.test(candidate)) {
      normalized.add(candidate);
    }
  }
  return normalized;
}

/**
 * Computes consecutive completed Daily Challenge days (UTC), anchored at
 * `todayUtcDate` (completed today) or `yesterdayUtcDate` (streak still active
 * pending today's attempt).
 *
 * Any UTC date in `frozenDatesDesc` bridges a missed day without breaking the
 * chain and without inflating the count of completed days.
 */
export function computeDailyChallengeStreak(
  completedDatesDesc: readonly string[],
  todayUtcDate: string,
  frozenDatesDesc: readonly string[] = [],
): number {
  const completedSet = normalizeDateSet(completedDatesDesc);
  if (completedSet.size === 0) return 0;

  const frozenSet = normalizeDateSet(frozenDatesDesc);
  const yesterdayUtcDate = shiftUtcDate(todayUtcDate, -1);

  let cursorDate: string;
  if (completedSet.has(todayUtcDate)) {
    cursorDate = todayUtcDate;
  } else if (completedSet.has(yesterdayUtcDate) || frozenSet.has(yesterdayUtcDate)) {
    cursorDate = yesterdayUtcDate;
  } else {
    return 0;
  }

  let streak = 0;
  // Bound iterations defensively to avoid runaway loops on malformed input.
  for (let steps = 0; steps < 400; steps += 1) {
    if (completedSet.has(cursorDate)) {
      streak += 1;
      cursorDate = shiftUtcDate(cursorDate, -1);
      continue;
    }
    if (frozenSet.has(cursorDate)) {
      cursorDate = shiftUtcDate(cursorDate, -1);
      continue;
    }
    break;
  }

  return streak;
}

/**
 * Determines whether yesterday (UTC) should be automatically protected by a
 * stored Streak Freeze.
 *
 * Returns `yesterdayUtcDate` when:
 *   1. The user has at least 1 stored freeze (`freezeCount >= 1`).
 *   2. Yesterday was neither completed nor already frozen.
 *   3. Two days ago (`today - 2`) was completed or frozen — i.e., there is an
 *      active streak worth preserving.
 */
export function shouldAutoApplyYesterdayFreeze(
  completedDatesDesc: readonly string[],
  frozenDatesDesc: readonly string[],
  todayUtcDate: string,
  freezeCount: number,
): string | null {
  if (freezeCount < 1) return null;

  const completedSet = normalizeDateSet(completedDatesDesc);
  const frozenSet = normalizeDateSet(frozenDatesDesc);
  const yesterdayUtcDate = shiftUtcDate(todayUtcDate, -1);

  if (completedSet.has(yesterdayUtcDate) || frozenSet.has(yesterdayUtcDate)) {
    return null;
  }

  const twoDaysAgoUtcDate = shiftUtcDate(todayUtcDate, -2);
  if (completedSet.has(twoDaysAgoUtcDate) || frozenSet.has(twoDaysAgoUtcDate)) {
    return yesterdayUtcDate;
  }

  return null;
}

/**
 * Returns the highest streak freeze milestone (`3`, `7`, or `14`) newly reached
 * by `currentStreak` above `lastMilestoneAwarded`, or `null` if no new
 * milestone was crossed.
 */
export function resolveEarnedFreezeMilestone(
  currentStreak: number,
  lastMilestoneAwarded: number,
): StreakFreezeMilestone | null {
  let earned: StreakFreezeMilestone | null = null;
  for (const milestone of STREAK_FREEZE_MILESTONES) {
    if (currentStreak >= milestone && milestone > lastMilestoneAwarded) {
      earned = milestone;
    }
  }
  return earned;
}

/**
 * Returns the next upcoming milestone (`3`, `7`, or `14`) the player has not
 * yet earned in the current streak run, or `null` once the 14-day milestone
 * has been earned.
 */
export function getNextFreezeMilestone(
  currentStreak: number,
  lastMilestoneAwarded: number,
): StreakFreezeMilestone | null {
  const floor = Math.max(currentStreak, lastMilestoneAwarded);
  for (const milestone of STREAK_FREEZE_MILESTONES) {
    if (milestone > floor) {
      return milestone;
    }
  }
  return null;
}
