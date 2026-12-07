export function sliceWithCursor<T extends { createdAt: string }, TCursor = Record<string, string>>(
  rows: T[],
  limit: number,
  pickCursorKey: (row: T) => TCursor,
): {
  items: T[];
  hasNextPage: boolean;
  nextCursor: TCursor | null;
} {
  const hasNextPage = rows.length > limit;
  const items = hasNextPage ? rows.slice(0, limit) : rows;
  const lastItem = items.at(-1);

  return {
    items,
    hasNextPage,
    nextCursor: hasNextPage && lastItem ? pickCursorKey(lastItem) : null,
  };
}
