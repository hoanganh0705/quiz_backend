import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';

import type { TagRow } from '../domain/ports/tag-repository.port';

export type TagCursorPayload = {
  createdAt: string;
  tagId: string;
};

export class TagCursorMapper {
  static parse(cursor: string): TagCursorPayload {
    const parsed = decodeBase64JsonCursor<TagCursorPayload>(cursor);

    if (!isIsoDateString(parsed.createdAt) || !isUuid(parsed.tagId)) {
      throwInvalidCursor();
    }

    return { createdAt: parsed.createdAt, tagId: parsed.tagId };
  }

  static serialize(tag: Pick<TagRow, 'createdAt' | 'tagId'>): string {
    return encodeBase64JsonCursor({ createdAt: tag.createdAt, tagId: tag.tagId });
  }
}
