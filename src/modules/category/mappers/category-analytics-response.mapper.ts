import type { CategoryAnalyticsResponseDto } from '../dto/response/category-analytics-response.dto';
import type { CategoryAnalytics } from '@/modules/quiz/domain/analytics';

export class CategoryAnalyticsResponseMapper {
  static toResponse(analytics: CategoryAnalytics): CategoryAnalyticsResponseDto {
    return {
      categoryId: analytics.categoryId,
      categoryName: analytics.categoryName,
      summary: {
        totalQuizzes: analytics.summary.totalQuizzes,
        activeQuizzes: analytics.summary.activeQuizzes,
        totalAttempts: analytics.summary.totalAttempts,
        uniquePlayers: analytics.summary.uniquePlayers,
        averageScore: analytics.summary.averageScore,
        averageRating: analytics.summary.averageRating,
      },
      topQuizzes: analytics.topQuizzes.map((q) => ({
        rank: q.rank,
        quizId: q.quizId,
        title: q.title,
        slug: q.slug,
        imageUrl: q.imageUrl,
        popularityScore: q.popularityScore,
        totalAttempts: q.totalAttempts,
        averageRating: q.averageRating,
        bookmarkCount: q.bookmarkCount,
      })),
      lastUpdated: analytics.lastUpdated,
    };
  }
}
