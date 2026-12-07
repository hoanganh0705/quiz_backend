import type { TagAnalytics } from '@/modules/quiz/domain/analytics';
import type { TagAnalyticsResponseDto } from '../dto/response/tag-analytics-response.dto';

export class TagAnalyticsResponseMapper {
  static toResponse(analytics: TagAnalytics): TagAnalyticsResponseDto {
    return {
      tagId: analytics.tagId,
      tagName: analytics.tagName,
      summary: {
        totalQuizzes: analytics.summary.totalQuizzes,
        activeQuizzes: analytics.summary.activeQuizzes,
        totalAttempts: analytics.summary.totalAttempts,
        uniquePlayers: analytics.summary.uniquePlayers,
        averageScore: analytics.summary.averageScore,
        averageRating: analytics.summary.averageRating,
      },
      topQuizzes: analytics.topQuizzes.map((quiz) => ({
        rank: quiz.rank,
        quizId: quiz.quizId,
        title: quiz.title,
        slug: quiz.slug,
        imageUrl: quiz.imageUrl,
        popularityScore: quiz.popularityScore,
        totalAttempts: quiz.totalAttempts,
        averageRating: quiz.averageRating,
        bookmarkCount: quiz.bookmarkCount,
      })),
      lastUpdated: analytics.lastUpdated,
    };
  }
}
