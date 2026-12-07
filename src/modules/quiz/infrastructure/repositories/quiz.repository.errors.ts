import {
  isPostgresForeignKeyViolation,
  isPostgresUniqueViolation,
  resolvePgError,
} from '@/common/utils/db-error.util';

import {
  QuizConflictError,
  QuizOperationFailedError,
  QuizSlugConflictError,
  QuizValidationError,
} from '@/modules/quiz/domain/errors';
import {
  QUIZ_LINK_IDS_INVALID_MESSAGE,
  QUIZ_SLUG_CONFLICT_MESSAGE,
} from '@/modules/quiz/quiz.constants';

const QUIZ_SLUG_UNIQUE_CONSTRAINT = 'uq_quizzes_slug_active';

/**
 * Maps raw PostgreSQL errors thrown by `createQuizWithInitialVersion`
 * into the typed domain-error hierarchy the application layer knows how
 * to handle.
 */
export function mapQuizCreateError(error: unknown): never {
  if (isPostgresUniqueViolation(error)) {
    const { constraint } = resolvePgError(error);
    if (!constraint || constraint === QUIZ_SLUG_UNIQUE_CONSTRAINT) {
      throw new QuizSlugConflictError(QUIZ_SLUG_CONFLICT_MESSAGE);
    }
    throw new QuizConflictError('Quiz resource conflict');
  }

  if (isPostgresForeignKeyViolation(error)) {
    throw new QuizValidationError(QUIZ_LINK_IDS_INVALID_MESSAGE);
  }

  throw new QuizOperationFailedError('Quiz operation failed');
}

/**
 * Same mapping as `mapQuizCreateError`, used by `updateQuizWithLinks`.
 */
export function mapQuizUpdateError(error: unknown): never {
  if (isPostgresUniqueViolation(error)) {
    const { constraint } = resolvePgError(error);
    if (!constraint || constraint === QUIZ_SLUG_UNIQUE_CONSTRAINT) {
      throw new QuizSlugConflictError(QUIZ_SLUG_CONFLICT_MESSAGE);
    }
    throw new QuizConflictError('Quiz resource conflict');
  }

  if (isPostgresForeignKeyViolation(error)) {
    throw new QuizValidationError(QUIZ_LINK_IDS_INVALID_MESSAGE);
  }

  throw new QuizOperationFailedError('Quiz operation failed');
}
