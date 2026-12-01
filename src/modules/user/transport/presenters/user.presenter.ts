import { Injectable } from '@nestjs/common';
import { ApiResponse } from '@/common/responses/api-response';
import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { QuizListResponseDto } from '@/modules/quiz/dto/response/quiz-list-response.dto';
import type { UserLookupResponseDto } from '../../dto/response/user-lookup.dto';
import type { UserMeResponseDto } from '../../dto/response/user-me.dto';
import type { UserAnalyticsResponseDto } from '../../dto/response/user-analytics.dto';
import type { UserActivityResponseDto } from '../../dto/response/user-activity.dto';
import type { UserRankingResponseDto } from '../../dto/response/user-ranking.dto';
import type { RecentlyPlayedQuizzesResponseDto } from '../../dto/response/recently-played-quizzes.dto';
import type { UserProfileBundleResponseDto } from '../../dto/response/user-profile-bundle.dto';

const wrapPaginatedDto = <T>(payload: {
  items: readonly T[];
  pagination: { limit: number; hasNextPage: boolean; nextCursor: string | null };
}): ApiResponseEnvelope<T[]> => ({
  data: [...payload.items],
  meta: {
    timestamp: new Date().toISOString(),
    pagination: {
      kind: 'cursor' as const,
      limit: payload.pagination.limit,
      hasNextPage: payload.pagination.hasNextPage,
      nextCursor: payload.pagination.nextCursor,
    },
  },
});

const ok = <T>(payload: T): ApiResponseEnvelope<T> => ApiResponse.ok(payload);

type EndpointFactory<D> = (data: D) => ApiResponseEnvelope<D>;
type PaginatedFactory<D> = (data: {
  items: readonly D[];
  pagination: { limit: number; hasNextPage: boolean; nextCursor: string | null };
}) => ApiResponseEnvelope<D[]>;

const me: EndpointFactory<UserMeResponseDto> = ok;
const userLookup: EndpointFactory<UserLookupResponseDto> = ok;
const ranking: EndpointFactory<UserRankingResponseDto> = ok;
const analytics: EndpointFactory<UserAnalyticsResponseDto> = ok;
const profileBundle: EndpointFactory<UserProfileBundleResponseDto> = ok;

const activity: PaginatedFactory<UserActivityResponseDto['items'][number]> = wrapPaginatedDto;
const userQuizzes: PaginatedFactory<QuizListResponseDto['items'][number]> = wrapPaginatedDto;

@Injectable()
export class UserPresenter {
  // Single-resource endpoints — wrap whole DTO as `data`.
  readonly getMe = me;
  readonly updateMe = me;
  readonly updateMeSettings = me;
  readonly getUserByUsername = userLookup;
  readonly getUserRanking = ranking;
  readonly getUserAnalytics = analytics;

  // Cursor-paginated list endpoints — `{ items, pagination }` unwrapped.
  readonly listMyActivity = activity;
  readonly listUserQuizzes = userQuizzes;

  readonly getRecentlyPlayedQuizzes = (payload: RecentlyPlayedQuizzesResponseDto) =>
    ApiResponse.page(payload.items, payload.pagination);

  readonly getMyProfileBundle = profileBundle;
  readonly getUserProfileBundle = profileBundle;
}
