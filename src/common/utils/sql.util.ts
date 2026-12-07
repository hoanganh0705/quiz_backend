/**
 * Escape PostgreSQL `LIKE` / `ILIKE` special wildcard characters (`\`, `%`, `_`)
 * so user-supplied search strings are matched literally.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
