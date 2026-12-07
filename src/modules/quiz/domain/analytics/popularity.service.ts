import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { METRICS_REPOSITORY_PORT } from './ports/metrics-repository.port';
import { QUIZ_ANALYTICS_REPOSITORY_PORT } from './ports/quiz-analytics.repository-port';

import type { MetricsRepositoryPort } from './ports/metrics-repository.port';
import type { QuizAnalyticsRepositoryPort } from './ports/quiz-analytics.repository-port';

const ATTEMPTS_WEIGHT = 0.5;
const BOOKMARKS_WEIGHT = 0.3;
const RATINGS_WEIGHT = 0.2;
const POPULARITY_SCALE = 10_000;

export function computePopularityScore(
  totalAttempts: number,
  bookmarkCount: number,
  ratingCount: number,
  maxAttempts: number,
  maxBookmarks: number,
  maxRatings: number,
): number {
  const normalizedAttempts = maxAttempts > 0 ? totalAttempts / maxAttempts : 0;
  const normalizedBookmarks = maxBookmarks > 0 ? bookmarkCount / maxBookmarks : 0;
  const normalizedRatings = maxRatings > 0 ? ratingCount / maxRatings : 0;

  const score =
    ATTEMPTS_WEIGHT * Math.min(normalizedAttempts, 1) +
    BOOKMARKS_WEIGHT * Math.min(normalizedBookmarks, 1) +
    RATINGS_WEIGHT * Math.min(normalizedRatings, 1);

  return score * POPULARITY_SCALE;
}

@Injectable()
export class PopularityService {
  constructor(
    @Inject(METRICS_REPOSITORY_PORT)
    private readonly metricsRepository: MetricsRepositoryPort,
    @Inject(QUIZ_ANALYTICS_REPOSITORY_PORT)
    private readonly analyticsRepository: QuizAnalyticsRepositoryPort,
    @InjectPinoLogger(PopularityService.name)
    private readonly logger: PinoLogger,
  ) {}

  async calculatePopularityScore(quizId: string): Promise<number> {
    const { maxAttempts, maxBookmarks, maxRatings } =
      await this.analyticsRepository.getMaxPopularityMetrics();

    return this.metricsRepository.calculatePopularityScore(
      quizId,
      maxAttempts,
      maxBookmarks,
      maxRatings,
    );
  }

  async refreshPopularityScores(quizIds: string[]): Promise<Map<string, number>> {
    const scores = new Map<string, number>();
    const stats = await this.analyticsRepository.getPopularityInputs();

    let maxAttempts = 1;
    let maxBookmarks = 1;
    let maxRatings = 1;
    const statsByQuizId = new Map<
      string,
      { totalAttempts: number; bookmarkCount: number; ratingCount: number }
    >();

    for (const s of stats) {
      const attempts = Number(s.totalAttempts);
      const bookmarks = Number(s.bookmarkCount);
      const ratings = Number(s.ratingCount);
      if (attempts > maxAttempts) maxAttempts = attempts;
      if (bookmarks > maxBookmarks) maxBookmarks = bookmarks;
      if (ratings > maxRatings) maxRatings = ratings;
      statsByQuizId.set(s.quizId, {
        totalAttempts: attempts,
        bookmarkCount: bookmarks,
        ratingCount: ratings,
      });
    }

    for (const quizId of quizIds) {
      try {
        const entry = statsByQuizId.get(quizId);
        const score = entry
          ? computePopularityScore(
              entry.totalAttempts,
              entry.bookmarkCount,
              entry.ratingCount,
              maxAttempts,
              maxBookmarks,
              maxRatings,
            )
          : 0;
        scores.set(quizId, score);
      } catch (error) {
        this.logger.error({
          event: 'popularity_score_calculation_failed',
          quizId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return scores;
  }
}
