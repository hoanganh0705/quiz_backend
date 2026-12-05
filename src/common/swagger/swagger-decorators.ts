import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  type ApiResponseOptions,
} from '@nestjs/swagger';

import { AUTH_SECURITY_NAME } from '@/core/swagger/swagger.config';

import { ErrorResponseExamples, ProblemDetailDto } from './swagger-schemas';

// ─── Pre-configured response options ─────────────────────────────────────────────

const unauthorizedOptions: ApiResponseOptions = {
  description: 'Missing or invalid authentication token',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.unauthorized,
};

const forbiddenOptions: ApiResponseOptions = {
  description: 'Authenticated user lacks required role or permission',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.forbidden,
};

const notFoundOptions: ApiResponseOptions = {
  description: 'The requested resource does not exist or has been deleted',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.notFound,
};

const badRequestOptions: ApiResponseOptions = {
  description: 'Request body, query, or params failed validation',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.badRequest,
};

const conflictOptions: ApiResponseOptions = {
  description: 'The request conflicts with the current state of the resource',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.conflict,
};

const tooManyRequestsOptions: ApiResponseOptions = {
  description: 'Rate limit exceeded',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.tooManyRequests,
};

const internalErrorOptions: ApiResponseOptions = {
  description: 'Unexpected server error',
  type: ProblemDetailDto,
  example: ErrorResponseExamples.internalServerError,
};

// ─── Authentication decorators ───────────────────────────────────────────────────

/**
 * Marks an endpoint as protected with JWT Bearer authentication.
 * Documents the 401 Unauthorized response.
 */
export const ApiAuth = (): MethodDecorator & ClassDecorator =>
  applyDecorators(ApiBearerAuth(AUTH_SECURITY_NAME), ApiUnauthorizedResponse(unauthorizedOptions));

// ─── Error response decorators ─────────────────────────────────────────────────

export const ApiUnauthorized = (): MethodDecorator => ApiUnauthorizedResponse(unauthorizedOptions);

export const ApiForbidden = (): MethodDecorator => ApiForbiddenResponse(forbiddenOptions);

export const ApiNotFound = (description?: string): MethodDecorator =>
  ApiNotFoundResponse({
    ...notFoundOptions,
    description: description ?? notFoundOptions.description,
  });

export const ApiBadRequest = (): MethodDecorator => ApiBadRequestResponse(badRequestOptions);

export const ApiConflict = (description?: string): MethodDecorator =>
  ApiConflictResponse({
    ...conflictOptions,
    description: description ?? conflictOptions.description,
  });

export const ApiTooManyRequests = (): MethodDecorator =>
  ApiTooManyRequestsResponse(tooManyRequestsOptions);

export const ApiInternalError = (): MethodDecorator =>
  ApiInternalServerErrorResponse(internalErrorOptions);

// ─── Success response decorators ─────────────────────────────────────────────────

export const ApiNoContent = (description = 'Operation completed successfully'): MethodDecorator =>
  ApiNoContentResponse({ description });

// ─── Endpoint pattern decorators ─────────────────────────────────────────────────

export const ApiAuthCreate = (responseOptions: ApiResponseOptions = {}): MethodDecorator =>
  applyDecorators(
    ApiAuth(),
    ApiCreatedResponse(responseOptions),
    ApiBadRequest(),
    ApiInternalError(),
  );

export const ApiAuthAction = (
  options: ApiResponseOptions & {
    summary?: string;
    description?: string;
    operationId?: string;
  } = {},
): MethodDecorator => {
  const { summary, description, operationId, ...responseOptions } = options;
  const operationOptions: { summary?: string; description?: string; operationId?: string } = {};
  if (summary) operationOptions.summary = summary;
  if (description) operationOptions.description = description;
  if (operationId) operationOptions.operationId = operationId;

  return applyDecorators(
    ApiAuth(),
    ...(Object.keys(operationOptions).length > 0 ? [ApiOperation(operationOptions)] : []),
    ApiOkResponse(responseOptions),
    ApiNotFound(),
    ApiConflict(),
    ApiForbidden(),
    ApiBadRequest(),
    ApiInternalError(),
  );
};

export const ApiAuthActionNoContent = (
  options:
    | string
    | {
        summary?: string;
        description?: string;
        operationId?: string;
        example?: unknown;
        examples?: Record<string, unknown>;
      } = {},
): MethodDecorator => {
  const isString = typeof options === 'string';
  const { summary, description, operationId } = isString
    ? {
        summary: undefined,
        description: undefined,
        operationId: undefined,
      }
    : options;
  const operationOptions: { summary?: string; description?: string; operationId?: string } = {};
  if (summary) operationOptions.summary = summary;
  if (description) operationOptions.description = description;
  if (operationId) operationOptions.operationId = operationId;

  return applyDecorators(
    ApiAuth(),
    ...(Object.keys(operationOptions).length > 0 ? [ApiOperation(operationOptions)] : []),
    ApiNoContent(isString ? options : (description ?? 'Operation completed successfully')),
    ApiNotFound(),
    ApiConflict(),
    ApiForbidden(),
    ApiBadRequest(),
    ApiInternalError(),
  );
};
