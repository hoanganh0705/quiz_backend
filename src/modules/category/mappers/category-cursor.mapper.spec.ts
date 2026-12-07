import { BadRequestException } from '@nestjs/common';

import { CategoryCursorMapper } from './category-cursor.mapper';
import { FollowedCategoryCursorMapper } from './followed-category-cursor.mapper';

const UUID_V7 = '0192f4d8-aaaa-7000-8000-000000000001';
const PG_TIMESTAMPTZ = '2026-06-05 12:30:00.123456+00';

describe('Category cursor mappers', () => {
  it('CategoryCursorMapper round-trips UUIDv7 + Postgres timestamptz + sort spec', () => {
    const encoded = CategoryCursorMapper.serialize(
      { createdAt: PG_TIMESTAMPTZ, name: 'Science', categoryId: UUID_V7 },
      { field: 'name', direction: 'asc' },
    );

    const parsed = CategoryCursorMapper.parse(encoded, { field: 'name', direction: 'asc' });

    expect(parsed).toStrictEqual({
      createdAt: PG_TIMESTAMPTZ,
      name: 'Science',
      categoryId: UUID_V7,
      sort: 'name',
      direction: 'asc',
    });
  });

  it('CategoryCursorMapper rejects sort mismatch with BadRequestException', () => {
    const encoded = CategoryCursorMapper.serialize(
      { createdAt: PG_TIMESTAMPTZ, name: 'Science', categoryId: UUID_V7 },
      { field: 'name', direction: 'asc' },
    );

    expect(() =>
      CategoryCursorMapper.parse(encoded, { field: 'createdAt', direction: 'desc' }),
    ).toThrow(BadRequestException);
  });

  it('FollowedCategoryCursorMapper round-trips UUIDv7 + Postgres timestamptz', () => {
    const encoded = FollowedCategoryCursorMapper.serialize({
      followedAt: PG_TIMESTAMPTZ,
      followId: UUID_V7,
    });

    expect(FollowedCategoryCursorMapper.parse(encoded)).toStrictEqual({
      followedAt: PG_TIMESTAMPTZ,
      followId: UUID_V7,
    });
  });

  it('throws BadRequestException on invalid UUID or timestamp', () => {
    const bad = Buffer.from(
      JSON.stringify({ followedAt: 'not-a-date', followId: 'not-a-uuid' }),
    ).toString('base64url');

    expect(() => FollowedCategoryCursorMapper.parse(bad)).toThrow(BadRequestException);
    expect(() => CategoryCursorMapper.parse('!!!invalid-base64')).toThrow(BadRequestException);
  });
});
