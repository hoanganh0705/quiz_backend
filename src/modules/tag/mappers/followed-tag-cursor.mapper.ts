import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';

export type FollowedTagCursorPayload = {
  followedAt: string;
  followId: string;
};

export class FollowedTagCursorMapper {
  static parse(cursor: string): FollowedTagCursorPayload {
    const parsed = decodeBase64JsonCursor<FollowedTagCursorPayload>(cursor);

    if (!isIsoDateString(parsed.followedAt) || !isUuid(parsed.followId)) {
      throwInvalidCursor();
    }

    return {
      followedAt: parsed.followedAt,
      followId: parsed.followId,
    };
  }

  static serialize(payload: FollowedTagCursorPayload): string {
    return encodeBase64JsonCursor({
      followedAt: payload.followedAt,
      followId: payload.followId,
    });
  }
}
