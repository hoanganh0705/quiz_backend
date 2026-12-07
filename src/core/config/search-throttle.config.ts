export const SEARCH_THROTTLE_VALUES = {
  search: { limit: 60, ttl: 60_000 },
} as const;

export type SearchThrottleConfig = typeof SEARCH_THROTTLE_VALUES;
