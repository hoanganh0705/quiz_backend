import type { FeaturedQuizzesQueryDto } from '../../dto/request/featured-quizzes-query.dto';
import type { ListQuizzesQueryDto } from '../../dto/request/list-quizzes-query.dto';
import type { RecommendedQuizzesQueryDto } from '../../dto/request/recommended-quizzes-query.dto';
import type {
  CreatorQuizAnalyticsDto,
  PopularQuizItemDto,
  TrendingQuizItemDto,
} from '../../dto/response/quiz-analytics.dto';
import type { QuizListResponseDto } from '../../dto/response/quiz-list-response.dto';
import type { RelatedQuizzesResponseDto } from '../../dto/response/related-quizzes-response.dto';

export const QUIZ_LISTING_PORT = Symbol('QUIZ_LISTING_PORT');

export interface QuizListingPort {
  listQuizzes(dto: ListQuizzesQueryDto): Promise<QuizListResponseDto>;

  listQuizzesByTag(params: {
    tagIds: string[];
    dto: ListQuizzesQueryDto;
  }): Promise<QuizListResponseDto>;

  getFeaturedQuizzes(query: FeaturedQuizzesQueryDto): Promise<RelatedQuizzesResponseDto>;

  getTrendingQuizzes(limit: number, categoryId?: string): Promise<TrendingQuizItemDto[]>;

  getPopularQuizzes(limit: number, categoryId?: string): Promise<PopularQuizItemDto[]>;

  getRecommendedQuizzes(
    userId: string,
    dto: RecommendedQuizzesQueryDto,
  ): Promise<RelatedQuizzesResponseDto>;

  getMyQuizAnalytics(userId: string): Promise<CreatorQuizAnalyticsDto>;

  listQuizzesByCreator(userId: string, dto: ListQuizzesQueryDto): Promise<QuizListResponseDto>;
}
