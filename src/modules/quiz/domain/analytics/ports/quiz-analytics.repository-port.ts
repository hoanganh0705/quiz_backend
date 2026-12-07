import type {
  AttemptAggregation,
  ReviewAggregation,
  TrendingQuiz,
  PopularQuiz,
  CategoryAnalytics,
  CreatorAnalytics,
  TagAnalytics,
  QuizStatsRow,
} from '../types';

export const QUIZ_ANALYTICS_REPOSITORY_PORT = Symbol('QUIZ_ANALYTICS_REPOSITORY_PORT');

export type QuizStatsUpsertPayload = {
  quizId: string;
  data: Partial<QuizStatsRow>;
};

export interface QuizAnalyticsRepositoryPort {
  getQuizStats(quizId: string): Promise<QuizStatsRow | null>;
  upsertQuizStats(quizId: string, data: Partial<QuizStatsRow>): Promise<void>;
  batchUpsertQuizStats(entries: QuizStatsUpsertPayload[]): Promise<void>;
  deleteQuizStats(quizId: string): Promise<void>;
  getQuizIdsByCategory(categoryId: string): Promise<string[]>;
  getAllActiveQuizIds(): Promise<string[]>;

  aggregateAttemptsByQuiz(quizId: string): Promise<AttemptAggregation>;
  aggregateReviewsByQuiz(quizId: string): Promise<ReviewAggregation>;
  aggregateBookmarksByQuiz(quizId: string): Promise<number>;

  getTrendingQuizzes(limit: number, categoryId?: string): Promise<TrendingQuiz[]>;
  getPopularQuizzes(limit: number, categoryId?: string): Promise<PopularQuiz[]>;

  getAllQuizStats(): Promise<QuizStatsRow[]>;

  getMaxPopularityMetrics(): Promise<{
    maxAttempts: number;
    maxBookmarks: number;
    maxRatings: number;
  }>;

  getPopularityInputs(): Promise<
    Array<{
      quizId: string;
      totalAttempts: number;
      bookmarkCount: number;
      ratingCount: number;
    }>
  >;

  getCategoryAnalytics(categoryId: string): Promise<CategoryAnalytics | null>;

  getCreatorAnalytics(userId: string): Promise<CreatorAnalytics>;

  getTagAnalytics(tagId: string): Promise<TagAnalytics | null>;

  getRecentAttemptsByQuiz(quizId: string, hours: number): Promise<number>;

  /**
   * Bulk variant of {@link getRecentAttemptsByQuiz}. Counts attempts in
   * the last `hours` window across every quiz in `quizIds` in a single
   * GROUP BY query. Used by the trending list to avoid N sequential
   * round-trips per candidate quiz.
   */
  getRecentAttemptsByQuizIds(quizIds: string[], hours: number): Promise<Map<string, number>>;
}
