import { computeDailyChallengeStreak, shiftUtcDate } from './daily-challenge-streak.util';

describe('daily-challenge-streak.util', () => {
  it('shifts UTC dates cleanly across month and year boundaries', () => {
    expect(shiftUtcDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftUtcDate('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('returns 0 when no completed dates exist', () => {
    expect(computeDailyChallengeStreak([], '2026-11-30')).toBe(0);
  });

  it('returns 0 when the latest completion is older than yesterday', () => {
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
});
