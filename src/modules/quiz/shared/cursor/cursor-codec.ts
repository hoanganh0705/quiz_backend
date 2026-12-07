import { QuizValidationError } from '../../domain/errors';

import type { QuizCursor } from '../../domain/ports/quiz-repository.port';
import type { QuizVersionCursor } from '../../domain/ports/quiz-version-repository.port';

function encode<T>(value: T): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodeObject(cursor: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new QuizValidationError('Invalid pagination cursor');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof QuizValidationError) {
      throw error;
    }
    throw new QuizValidationError('Invalid pagination cursor');
  }
}

export function encodeQuizCursor(cursor: QuizCursor): string {
  return encode(cursor);
}

export function decodeQuizCursor(cursor: string): QuizCursor {
  const obj = decodeObject(cursor);
  if (
    typeof obj.createdAt !== 'string' ||
    obj.createdAt.length === 0 ||
    typeof obj.quizId !== 'string' ||
    obj.quizId.length === 0
  ) {
    throw new QuizValidationError('Invalid pagination cursor');
  }
  if (
    obj.sortValue !== undefined &&
    (typeof obj.sortValue !== 'number' || !Number.isFinite(obj.sortValue))
  ) {
    throw new QuizValidationError('Invalid pagination cursor');
  }
  return {
    createdAt: obj.createdAt,
    quizId: obj.quizId,
    ...(obj.sortValue !== undefined ? { sortValue: obj.sortValue } : {}),
  };
}

export function encodeVersionCursor(cursor: QuizVersionCursor): string {
  return encode(cursor);
}

export function decodeVersionCursor(cursor: string): QuizVersionCursor {
  const obj = decodeObject(cursor);
  if (
    typeof obj.createdAt !== 'string' ||
    obj.createdAt.length === 0 ||
    typeof obj.quizVersionId !== 'string' ||
    obj.quizVersionId.length === 0
  ) {
    throw new QuizValidationError('Invalid pagination cursor');
  }
  return {
    createdAt: obj.createdAt,
    quizVersionId: obj.quizVersionId,
  };
}
