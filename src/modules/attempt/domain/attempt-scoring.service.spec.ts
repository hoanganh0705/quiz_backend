import { AttemptScoringService } from './attempt-scoring.service';

describe('AttemptScoringService', () => {
  describe('calculateScorePercent', () => {
    it('returns 0.00 when totalAnswers is 0', () => {
      expect(AttemptScoringService.calculateScorePercent(0, 0)).toBe('0.00');
    });

    it('computes percentage rounded to two decimal places', () => {
      expect(AttemptScoringService.calculateScorePercent(2, 3)).toBe('66.67');
      expect(AttemptScoringService.calculateScorePercent(5, 5)).toBe('100.00');
    });
  });

  describe('calculateTimeTakenMs', () => {
    it('returns elapsed milliseconds for valid timestamps', () => {
      expect(
        AttemptScoringService.calculateTimeTakenMs(
          '2026-01-01T00:00:00.000Z',
          '2026-01-01T00:01:30.000Z',
        ),
      ).toBe(90_000);
    });

    it('clamps negative elapsed time to 0', () => {
      expect(
        AttemptScoringService.calculateTimeTakenMs(
          '2026-01-01T00:05:00.000Z',
          '2026-01-01T00:00:00.000Z',
        ),
      ).toBe(0);
    });

    it('clamps elapsed time exceeding PostgreSQL int32 max to 2147483647', () => {
      expect(
        AttemptScoringService.calculateTimeTakenMs(
          '2025-01-01T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z',
        ),
      ).toBe(2_147_483_647);
    });
  });

  describe('calculateXpEarned', () => {
    it('awards rewardXp when score meets or exceeds passingScorePercent', () => {
      expect(AttemptScoringService.calculateXpEarned('70.00', 70, 50)).toBe(50);
      expect(AttemptScoringService.calculateXpEarned('100.00', 70, 50)).toBe(50);
    });

    it('awards 0 XP when score is below passingScorePercent', () => {
      expect(AttemptScoringService.calculateXpEarned('69.99', 70, 50)).toBe(0);
    });
  });
});
