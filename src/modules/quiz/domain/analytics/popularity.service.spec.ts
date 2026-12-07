import { PopularityService } from './popularity.service';

import type { MetricsRepositoryPort } from './ports/metrics-repository.port';
import type { QuizAnalyticsRepositoryPort } from './ports/quiz-analytics.repository-port';
import type { PinoLogger } from 'nestjs-pino';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('PopularityService (Q-16 & Q-19)', () => {
  it('computes normalized popularity scores in memory without 3N DB queries', async () => {
    const metricsRepo = {
      calculatePopularityScore: jest.fn(),
    } as unknown as MetricsRepositoryPort;
    const analyticsRepo = {
      getPopularityInputs: jest.fn().mockResolvedValue([
        { quizId: 'q1', totalAttempts: 100, bookmarkCount: 50, ratingCount: 20 },
        { quizId: 'q2', totalAttempts: 50, bookmarkCount: 0, ratingCount: 10 },
      ]),
    } as unknown as QuizAnalyticsRepositoryPort;

    const service = new PopularityService(metricsRepo, analyticsRepo, makeLogger());
    const scores = await service.refreshPopularityScores(['q1', 'q2', 'q3']);

    expect(metricsRepo.calculatePopularityScore).not.toHaveBeenCalled();
    expect(scores.get('q1')).toBeCloseTo(10_000, 5);
    // 0.5 * (50/100) + 0.3 * 0 + 0.2 * (10/20) = 0.25 + 0 + 0.10 = 0.35 * 10000 = 3500
    expect(scores.get('q2')).toBeCloseTo(3_500, 5);
    expect(scores.get('q3')).toBe(0);
  });

  it('delegates single-quiz calculation using repository max metrics without DRIZZLE', async () => {
    const metricsRepo = {
      calculatePopularityScore: jest.fn().mockResolvedValue(4200),
    } as unknown as MetricsRepositoryPort;
    const analyticsRepo = {
      getMaxPopularityMetrics: jest
        .fn()
        .mockResolvedValue({ maxAttempts: 200, maxBookmarks: 40, maxRatings: 10 }),
    } as unknown as QuizAnalyticsRepositoryPort;

    const service = new PopularityService(metricsRepo, analyticsRepo, makeLogger());
    const score = await service.calculatePopularityScore('q1');

    expect(score).toBe(4200);
    expect(metricsRepo.calculatePopularityScore).toHaveBeenCalledWith('q1', 200, 40, 10);
  });
});
