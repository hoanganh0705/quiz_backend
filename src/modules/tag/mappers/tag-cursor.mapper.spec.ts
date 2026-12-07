import { BadRequestException } from '@nestjs/common';

import { FollowedTagCursorMapper } from './followed-tag-cursor.mapper';
import { TagCursorMapper } from './tag-cursor.mapper';

const UUID_V7 = '0192f4d8-bbbb-7000-8000-000000000001';
const PG_TIMESTAMPTZ = '2026-06-05 12:30:00.123456+00';

describe('Tag cursor mappers', () => {
  it('TagCursorMapper round-trips UUIDv7 + Postgres timestamptz', () => {
    const encoded = TagCursorMapper.serialize({ createdAt: PG_TIMESTAMPTZ, tagId: UUID_V7 });

    expect(TagCursorMapper.parse(encoded)).toStrictEqual({
      createdAt: PG_TIMESTAMPTZ,
      tagId: UUID_V7,
    });
  });

  it('FollowedTagCursorMapper round-trips UUIDv7 + Postgres timestamptz', () => {
    const encoded = FollowedTagCursorMapper.serialize({
      followedAt: PG_TIMESTAMPTZ,
      followId: UUID_V7,
    });

    expect(FollowedTagCursorMapper.parse(encoded)).toStrictEqual({
      followedAt: PG_TIMESTAMPTZ,
      followId: UUID_V7,
    });
  });

  it('throws BadRequestException on malformed cursor payloads', () => {
    const bad = Buffer.from(JSON.stringify({ createdAt: 'nope', tagId: '123' })).toString(
      'base64url',
    );

    expect(() => TagCursorMapper.parse(bad)).toThrow(BadRequestException);
    expect(() => FollowedTagCursorMapper.parse(bad)).toThrow(BadRequestException);
  });
});
