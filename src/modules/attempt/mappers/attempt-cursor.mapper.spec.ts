import { BadRequestException } from '@nestjs/common';

import { AttemptCursorMapper } from './attempt-cursor.mapper';

const VALID_UUID = '0195f1a2-3b4c-7d5e-8f60-123456789abc';

describe('AttemptCursorMapper', () => {
  it('round-trips createdAt, completedAt, and numeric score cursors', () => {
    const scoreCursor = AttemptCursorMapper.serialize({
      sortBy: 'score',
      sortValue: 85.5,
      attemptId: VALID_UUID,
    });
    expect(AttemptCursorMapper.parse(scoreCursor, 'score')).toEqual({
      sortBy: 'score',
      sortValue: 85.5,
      attemptId: VALID_UUID,
    });

    const nullCompletedCursor = AttemptCursorMapper.serialize({
      sortBy: 'completedAt',
      sortValue: null,
      attemptId: VALID_UUID,
    });
    expect(AttemptCursorMapper.parse(nullCompletedCursor, 'completedAt')).toEqual({
      sortBy: 'completedAt',
      sortValue: null,
      attemptId: VALID_UUID,
    });
  });

  it('rejects a cursor whose sortBy does not match expectedSortBy', () => {
    const createdCursor = AttemptCursorMapper.serialize({
      sortBy: 'createdAt',
      sortValue: '2026-01-01T00:00:00.000Z',
      attemptId: VALID_UUID,
    });

    expect(() => AttemptCursorMapper.parse(createdCursor, 'score')).toThrow(BadRequestException);
  });

  it('rejects a cursor with a non-UUID attemptId', () => {
    const badCursor = AttemptCursorMapper.serialize({
      sortBy: 'createdAt',
      sortValue: '2026-01-01T00:00:00.000Z',
      attemptId: 'not-a-uuid',
    });

    expect(() => AttemptCursorMapper.parse(badCursor, 'createdAt')).toThrow(BadRequestException);
  });

  it('rejects string sortValue when sortBy is score', () => {
    const badCursor = AttemptCursorMapper.serialize({
      sortBy: 'score',
      sortValue: '85.50',
      attemptId: VALID_UUID,
    });

    expect(() => AttemptCursorMapper.parse(badCursor, 'score')).toThrow(BadRequestException);
  });
});
