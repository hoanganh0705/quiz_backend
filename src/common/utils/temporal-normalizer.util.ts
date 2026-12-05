/**
 * Temporal field normalization utilities.
 *
 * Used by both `ResponseFormatInterceptor` (to normalize raw service DTOs that
 * bypass the presenter) and `ApiResponse` factory (to normalize data that passes
 * through a presenter before it is wrapped in the canonical envelope).
 *
 * The `isTemporalKey` function identifies fields that contain timestamps by
 * checking for common suffixes (time, timestamp, date, at).
 *
 * The `normalizeIsoString` function converts any parseable date string to the
 * canonical ISO 8601 format used throughout the API responses.
 */

import { isObjectRecord } from '@/common/utils/object.util';

const MAX_NESTING_DEPTH = 10;

/**
 * Matches camelCase or snake_case temporal field names without matching
 * unrelated English words ending in "at" (e.g. `format`, `chat`, `seat`, `stat`).
 */
const TEMPORAL_KEY_PATTERN =
  /(?:^(?:time|timestamp|date|updated)$|(?:At|_at|Time|_time|Timestamp|_timestamp|Date|_date|Updated|_updated)$)/;

/**
 * Only normalize strings that already look like full date-time timestamps
 * (ISO-8601 or PostgreSQL `YYYY-MM-DD HH:mm:ss...`), leaving date-only strings
 * (`2026-06-30`) and numeric strings (`"1"`, `"2026"`) untouched.
 */
const TIMESTAMP_VALUE_PATTERN = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}/;

/**
 * Identify fields that contain timestamp values by their naming convention.
 *
 * Examples: createdAt, updatedAt, deletedAt, startTime, endTimestamp, expiresDate,
 *           lastUpdated, created_at
 * Non-matches: username, email, isPublic, format, chat, seat, stat
 */
export function isTemporalKey(key: string): boolean {
  return TEMPORAL_KEY_PATTERN.test(key);
}

/**
 * Convert a date-time string to canonical ISO 8601 format.
 * Returns the input unchanged if it is not a full timestamp or parsing fails.
 *
 * Examples:
 *   "2026-07-14T10:30:00.000Z"   → "2026-07-14T10:30:00.000Z" (unchanged)
 *   "2026-07-14T10:30:00Z"       → "2026-07-14T10:30:00.000Z" (padded)
 *   "2026-07-14 10:30:19.156+00" → "2026-07-14T10:30:19.156Z" (Postgres → ISO)
 *   "2026-07-14"                 → "2026-07-14" (date-only unchanged)
 *   "not-a-date"                 → "not-a-date" (unchanged)
 */
export function normalizeIsoString(value: string): string {
  if (!TIMESTAMP_VALUE_PATTERN.test(value)) {
    return value;
  }

  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  const normalized = new Date(parsed).toISOString();
  return normalized !== value ? normalized : value;
}

/**
 * Recursively normalize all temporal fields in a value to ISO 8601 strings.
 * Stops descending at MAX_NESTING_DEPTH to prevent stack overflow.
 *
 * Handles: null, undefined, Date instances, strings, arrays, and plain objects.
 * Skips: class instances, functions, symbols, circular references (depth limit).
 */
export function normalizeTemporalFields(value: unknown, depth = 0): unknown {
  if (depth > MAX_NESTING_DEPTH) {
    return value;
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === 'string') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeTemporalFields(item, depth + 1));
  }

  if (isPlainObject(value)) {
    const normalized: Record<string, unknown> = {};

    for (const [key, entryValue] of Object.entries(value)) {
      const processed = normalizeTemporalFields(entryValue, depth + 1);

      if (isTemporalKey(key) && typeof processed === 'string') {
        normalized[key] = normalizeIsoString(processed);
      } else {
        normalized[key] = processed;
      }
    }

    return normalized;
  }

  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isObjectRecord(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}
