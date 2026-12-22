import {
  computeDailyChallengeStreak,
  getNextFreezeMilestone,
  resolveEarnedFreezeMilestone,
  shiftUtcDate,
  shouldAutoApplyYesterdayFreeze,
} from './daily-challenge-streak.util';

describe('daily-challenge-streak.util', () => {
  it('shifts UTC dates cleanly across month and year boundaries', () => {
    expect(shiftUtcDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftUtcDate('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('returns 0 when no completed dates exist', () => {
    expect(computeDailyChallengeStreak([], '2026-11-30')).toBe(0);
  });

  it('returns 0 when the latest completion is older than yesterday and unfrozen', () => {
    expect(computeDailyChallengeStreak(['2026-11-28', '2026-11-27'], '2026-11-30')).toBe(0);
  });

  it('counts consecutive days anchored at yesterday when today is still pending', () => {
    expect(
      computeDailyChallengeStreak(['2026-11-29', '2026-11-28', '2026-11-26'], '2026-11-30'),
    ).toBe(2);
  });

  it('counts consecutive days anchored at today and ignores duplicate dates', () => {
    expect(
      computeDailyChallengeStreak(
        ['2026-11-30T00:00:00.000Z', '2026-11-30', '2026-11-29', '2026-11-28'],
        '2026-11-30',
      ),
    ).toBe(3);
  });

  it('bridges a missed day when yesterday is frozen without inflating completed count', () => {
    // Completed Nov 28 & Nov 27, missed Nov 29 (frozen), viewing on Nov 30 before today's play
    expect(
      computeDailyChallengeStreak(['2026-11-28', '2026-11-27'], '2026-11-30', ['2026-11-29']),
    ).toBe(2);

    // Completing Nov 30 extends streak to 3
    expect(
      computeDailyChallengeStreak(['2026-11-30', '2026-11-28', '2026-11-27'], '2026-11-30', [
        '2026-11-29',
      ]),
    ).toBe(3);
  });

  it('auto-applies yesterday freeze only when a single day was missed with an active streak and freeze available', () => {
    expect(shouldAutoApplyYesterdayFreeze(['2026-11-28', '2026-11-27'], [], '2026-11-30', 1)).toBe(
      '2026-11-29',
    );

    // No freeze stored
    expect(
      shouldAutoApplyYesterdayFreeze(['2026-11-28', '2026-11-27'], [], '2026-11-30', 0),
    ).toBeNull();

    // Already completed yesterday
    expect(
      shouldAutoApplyYesterdayFreeze(['2026-11-29', '2026-11-28'], [], '2026-11-30', 2),
    ).toBeNull();

    // Already frozen yesterday
    expect(
      shouldAutoApplyYesterdayFreeze(['2026-11-28'], ['2026-11-29'], '2026-11-30', 2),
    ).toBeNull();

    // Missed 2+ days — streak already broken
    expect(shouldAutoApplyYesterdayFreeze(['2026-11-27'], [], '2026-11-30', 2)).toBeNull();
  });

  it('resolves 3, 7, and 14-day streak freeze milestones and next milestone progression', () => {
    expect(resolveEarnedFreezeMilestone(2, 0)).toBeNull();
    expect(resolveEarnedFreezeMilestone(3, 0)).toBe(3);
    expect(resolveEarnedFreezeMilestone(3, 3)).toBeNull();
    expect(resolveEarnedFreezeMilestone(7, 3)).toBe(7);
    expect(resolveEarnedFreezeMilestone(14, 7)).toBe(14);
    expect(resolveEarnedFreezeMilestone(15, 14)).toBeNull();

    expect(getNextFreezeMilestone(0, 0)).toBe(3);
    expect(getNextFreezeMilestone(3, 3)).toBe(7);
    expect(getNextFreezeMilestone(7, 7)).toBe(14);
    expect(getNextFreezeMilestone(14, 14)).toBeNull();
  });
});
