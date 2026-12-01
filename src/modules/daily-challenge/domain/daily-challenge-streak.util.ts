const UTC_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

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

/**
 * Computes consecutive completed Daily Challenge days (UTC), anchored at
 * `todayUtcDate` (completed today) or `yesterdayUtcDate` (streak still active
 * pending today's attempt).
 */
export function computeDailyChallengeStreak(
  completedDatesDesc: readonly string[],
  todayUtcDate: string,
): number {
  if (completedDatesDesc.length === 0) return 0;

  const uniqueDatesDesc: string[] = [];
  for (const rawDate of completedDatesDesc) {
    const normalized = rawDate.slice(0, 10);
    if (!UTC_DATE_RE.test(normalized)) continue;
    if (
      uniqueDatesDesc.length === 0 ||
      uniqueDatesDesc[uniqueDatesDesc.length - 1] !== normalized
    ) {
      uniqueDatesDesc.push(normalized);
    }
  }

  if (uniqueDatesDesc.length === 0) return 0;

  const yesterdayUtcDate = shiftUtcDate(todayUtcDate, -1);
  const latest = uniqueDatesDesc[0];
  if (latest !== todayUtcDate && latest !== yesterdayUtcDate) {
    return 0;
  }

  let streak = 1;
  let expectedPrevDate = shiftUtcDate(latest, -1);

  for (let i = 1; i < uniqueDatesDesc.length; i += 1) {
    if (uniqueDatesDesc[i] !== expectedPrevDate) {
      break;
    }
    streak += 1;
    expectedPrevDate = shiftUtcDate(expectedPrevDate, -1);
  }

  return streak;
}
