import { BadRequestException } from '@nestjs/common';

import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
} from '@/common/utils/cursor.util';
import { isUuidV7Strict } from '@/common/utils/id-generator';

interface RecentlyPlayedCursorPayload {
  playedAt: string;
  attemptId: string;
}

/**
 * Cursor codec for the `GET /users/me/recently-played-quizzes` endpoint.
 *
 * Mirrors `UserBadgeCursorMapper` / `UserActivityCursorMapper`: the cursor is
 * a base64url-encoded `{ playedAt: ISO-8601, attemptId: UUIDv7 }` payload.
 * Tampered cursors throw `BadRequestException('Invalid cursor')` rather
 * than propagating `undefined` into the SQL cursor comparison.
 */
export class RecentlyPlayedCursorMapper {
  static parse(cursor: string): RecentlyPlayedCursorPayload {
    const parsed = decodeBase64JsonCursor<RecentlyPlayedCursorPayload>(cursor);

    if (!isIsoDateString(parsed.playedAt) || !isUuidV7Strict(parsed.attemptId)) {
      throw new BadRequestException('Invalid cursor');
    }

    return { playedAt: parsed.playedAt, attemptId: parsed.attemptId };
  }

  static serialize(this: void, payload: RecentlyPlayedCursorPayload): string {
    return encodeBase64JsonCursor({
      playedAt: payload.playedAt,
      attemptId: payload.attemptId,
    });
  }
}
