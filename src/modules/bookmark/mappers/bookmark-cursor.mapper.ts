import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';

export interface BookmarkCursorPayload {
  bookmarkedAt: string;
  bookmarkId: string;
}

export class BookmarkCursorMapper {
  static parse(cursor: string): BookmarkCursorPayload {
    const parsed = decodeBase64JsonCursor<BookmarkCursorPayload>(cursor);

    if (!isIsoDateString(parsed.bookmarkedAt) || !isUuid(parsed.bookmarkId)) {
      throwInvalidCursor();
    }

    return {
      bookmarkedAt: parsed.bookmarkedAt,
      bookmarkId: parsed.bookmarkId,
    };
  }

  static serialize(payload: BookmarkCursorPayload): string {
    return encodeBase64JsonCursor({
      bookmarkedAt: payload.bookmarkedAt,
      bookmarkId: payload.bookmarkId,
    });
  }
}
