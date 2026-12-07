import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';
import { isUuidV7Strict } from '@/common/utils/id-generator';

import type { CommentCursor } from '../domain/types';

export type { CommentCursor };

export function parseCommentCursor(raw: string): CommentCursor {
  const parsed = decodeBase64JsonCursor<{ createdAt?: unknown; id?: unknown }>(raw);

  if (!isIsoDateString(parsed.createdAt) || !isUuidV7Strict(parsed.id)) {
    throwInvalidCursor();
  }

  return {
    createdAt: parsed.createdAt,
    id: parsed.id,
  };
}

export function serializeCommentCursor(cursor: CommentCursor | null): string | null {
  if (!cursor) {
    return null;
  }

  return encodeBase64JsonCursor({
    createdAt: cursor.createdAt,
    id: cursor.id,
  });
}
