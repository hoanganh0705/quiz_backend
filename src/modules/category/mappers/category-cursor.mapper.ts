import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
  throwInvalidCursor,
} from '@/common/utils/cursor.util';

import type { CategoryRow, CategorySortSpec } from '../domain/ports/category-repository.port';
import type { CategoryCursorPayload } from '../types/category.types';

export class CategoryCursorMapper {
  static parse(cursor: string, expectedSort?: CategorySortSpec): CategoryCursorPayload {
    const parsed = decodeBase64JsonCursor<CategoryCursorPayload>(cursor);

    if (!isIsoDateString(parsed.createdAt) || !isUuid(parsed.categoryId)) {
      throwInvalidCursor();
    }

    if (parsed.sort !== undefined && parsed.sort !== 'createdAt' && parsed.sort !== 'name') {
      throwInvalidCursor();
    }

    if (
      parsed.direction !== undefined &&
      parsed.direction !== 'asc' &&
      parsed.direction !== 'desc'
    ) {
      throwInvalidCursor();
    }

    if (parsed.name !== undefined && typeof parsed.name !== 'string') {
      throwInvalidCursor();
    }

    if (expectedSort) {
      if (parsed.sort !== undefined && parsed.sort !== expectedSort.field) {
        throwInvalidCursor();
      }
      if (parsed.direction !== undefined && parsed.direction !== expectedSort.direction) {
        throwInvalidCursor();
      }
      if (expectedSort.field === 'name' && typeof parsed.name !== 'string') {
        throwInvalidCursor();
      }
    }

    return {
      createdAt: parsed.createdAt,
      categoryId: parsed.categoryId,
      ...(parsed.name !== undefined ? { name: parsed.name } : {}),
      ...(parsed.sort !== undefined ? { sort: parsed.sort } : {}),
      ...(parsed.direction !== undefined ? { direction: parsed.direction } : {}),
    };
  }

  static serialize(
    category: Pick<CategoryRow, 'createdAt' | 'categoryId' | 'name'>,
    sort?: CategorySortSpec,
  ): string {
    return encodeBase64JsonCursor({
      createdAt: category.createdAt,
      name: category.name,
      categoryId: category.categoryId,
      ...(sort ? { sort: sort.field, direction: sort.direction } : {}),
    });
  }
}
