import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';

interface FollowCursorPayload {
  followedAt: string;
  followId: string;
}

export class FollowedCategoryCursorMapper {
  static parse(cursor: string): FollowCursorPayload {
    const parsed = decodeBase64JsonCursor<FollowCursorPayload>(cursor);

    if (!isIsoDateString(parsed.followedAt) || !isUuid(parsed.followId)) {
      throwInvalidCursor();
    }

    return {
      followedAt: parsed.followedAt,
      followId: parsed.followId,
    };
  }

  static serialize(payload: FollowCursorPayload): string {
    return encodeBase64JsonCursor({
      followedAt: payload.followedAt,
      followId: payload.followId,
    });
  }
}
