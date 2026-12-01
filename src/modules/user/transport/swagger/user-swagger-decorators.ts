import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiParam,
} from '@nestjs/swagger';
import { ErrorResponseExamples, ProblemDetailDto } from '@/common/swagger/swagger-schemas';
import { ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';
import { UserMeResponseDto } from '../../dto/response/user-me.dto';
import { UserLookupResponseDto } from '../../dto/response/user-lookup.dto';
import { UserAnalyticsResponseDto } from '../../dto/response/user-analytics.dto';
import { UserActivityItemDto } from '../../dto/response/user-activity.dto';
import { UserRankingResponseDto } from '../../dto/response/user-ranking.dto';
import { QuizListItemDto } from '@/modules/quiz/dto/response/quiz-list-item.dto';
import {
  USER_ME_EXAMPLE,
  USER_ME_UPDATED_EXAMPLE,
  USER_ME_SETTINGS_UPDATED_EXAMPLE,
} from './examples/me.examples';
import { USER_LOOKUP_EXAMPLE } from './examples/lookup.examples';
import { USER_ACTIVITY_EXAMPLE } from './examples/badges.examples';
import { USER_RANKING_EXAMPLE, USER_ANALYTICS_EXAMPLE } from './examples/analytics.examples';
import { USER_QUIZZES_EXAMPLE } from './examples/quizzes.examples';

export const badRequestOptions = {
  description: 'Request body, query, or params failed validation',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.badRequest,
};

export const notFoundOptions = {
  description: 'The requested user or resource does not exist',
  type: ProblemDetailDto,
  example: {
    ...ErrorResponseExamples.notFound,
    instance: '/users/660e8400-e29b-71d4-a716-446655440000',
  },
};

export const internalErrorOptions = {
  description: 'Unexpected server error',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.internalServerError,
};

const combineResponses = (...decorators: MethodDecorator[]): MethodDecorator =>
  applyDecorators(...decorators);

export const ApiUserMeResponse = (): MethodDecorator =>
  ApiOkResource(UserMeResponseDto, {
    description: 'Returns profile.',
    example: USER_ME_EXAMPLE,
  });

export const ApiUserLookupResponse = (): MethodDecorator =>
  ApiOkResource(UserLookupResponseDto, {
    description: 'Returns the public identity projection for the requested username.',
    example: USER_LOOKUP_EXAMPLE,
  });

export const ApiUserMeUpdatedResponse = (): MethodDecorator =>
  ApiOkResource(UserMeResponseDto, {
    description: 'Updates profile.',
    example: USER_ME_UPDATED_EXAMPLE,
  });

export const ApiUserSettingsUpdatedResponse = (): MethodDecorator =>
  ApiOkResource(UserMeResponseDto, {
    description: 'Updates settings.',
    example: USER_ME_SETTINGS_UPDATED_EXAMPLE,
  });

export const ApiUserActivityResponse = (): MethodDecorator =>
  ApiOkResourceList(UserActivityItemDto, 'cursor', {
    description:
      "Returns activity. Honours the authenticated user's `showActivity` " +
      'privacy flag (403 when the flag is false and the requester is not the owner).',
    example: USER_ACTIVITY_EXAMPLE,
  });

export const ApiUserRankingResponse = (): MethodDecorator =>
  ApiOkResource(UserRankingResponseDto, {
    description:
      'Returns ranking. Note: the first call for a user with no ranking record creates one (write-on-read).',
    example: USER_RANKING_EXAMPLE,
  });

export const ApiUserAnalyticsResponse = (): MethodDecorator =>
  ApiOkResource(UserAnalyticsResponseDto, {
    description: 'Returns analytics.',
    example: USER_ANALYTICS_EXAMPLE,
  });

export const ApiUserQuizListResponse = (): MethodDecorator =>
  ApiOkResourceList(QuizListItemDto, 'cursor', {
    description: 'Returns quizzes.',
    example: USER_QUIZZES_EXAMPLE,
  });

export const ApiInternalError = (): MethodDecorator =>
  ApiInternalServerErrorResponse(internalErrorOptions);

export const ApiBadRequestAndInternal = (): MethodDecorator =>
  combineResponses(
    ApiBadRequestResponse(badRequestOptions),
    ApiInternalServerErrorResponse(internalErrorOptions),
  );

export const ApiNotFoundAndInternal = (): MethodDecorator =>
  combineResponses(
    ApiNotFoundResponse(notFoundOptions),
    ApiInternalServerErrorResponse(internalErrorOptions),
  );

export const ApiNotFoundBadRequestInternal = (): MethodDecorator =>
  combineResponses(
    ApiNotFoundResponse(notFoundOptions),
    ApiBadRequestResponse(badRequestOptions),
    ApiInternalServerErrorResponse(internalErrorOptions),
  );

export const ApiUserIdParam = () =>
  ApiParam({
    name: 'userId',
    description: 'UUID of the target user',
    format: 'uuid',
    example: '550e8400-e29b-71d4-a716-446655440000',
  });
