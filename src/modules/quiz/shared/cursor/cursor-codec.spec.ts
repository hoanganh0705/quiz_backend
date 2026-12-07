import { QuizValidationError } from '../../domain/errors';

import {
  decodeQuizCursor,
  decodeVersionCursor,
  encodeQuizCursor,
  encodeVersionCursor,
} from './cursor-codec';

const b64 = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

describe('cursor-codec (Q-08 validation)', () => {
  it('round-trips a quiz cursor including sortValue', () => {
    const cursor = { createdAt: '2026-01-01T00:00:00.000Z', quizId: 'q-1', sortValue: 4.5 };
    expect(decodeQuizCursor(encodeQuizCursor(cursor))).toEqual(cursor);
  });

  it('round-trips a quiz cursor without sortValue', () => {
    const cursor = { createdAt: '2026-01-01T00:00:00.000Z', quizId: 'q-1' };
    expect(decodeQuizCursor(encodeQuizCursor(cursor))).toEqual(cursor);
  });

  it('round-trips a version cursor', () => {
    const cursor = { createdAt: '2026-01-01T00:00:00.000Z', quizVersionId: 'v-1' };
    expect(decodeVersionCursor(encodeVersionCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ['not base64 json', 'bad!!cursor'],
    ['empty object', b64({})],
    ['array payload', b64([])],
    ['missing quizId', b64({ createdAt: 'x' })],
    ['non-numeric sortValue', b64({ createdAt: 'x', quizId: 'y', sortValue: 'nope' })],
  ])('rejects malformed quiz cursor (%s) with QuizValidationError', (_label, raw) => {
    expect(() => decodeQuizCursor(raw)).toThrow(QuizValidationError);
  });

  it('rejects malformed version cursor with QuizValidationError', () => {
    expect(() => decodeVersionCursor(b64({ createdAt: 'x' }))).toThrow(QuizValidationError);
  });
});
