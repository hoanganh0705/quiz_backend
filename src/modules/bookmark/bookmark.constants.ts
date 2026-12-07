export const COLLECTION_NOT_FOUND_MESSAGE = 'Bookmark collection not found';
export const COLLECTION_FORBIDDEN_MESSAGE = 'You do not have permission to manage this collection';
export const COLLECTION_NAME_CONFLICT_MESSAGE = 'A collection with this name already exists';
export const BOOKMARK_NOT_FOUND_MESSAGE = 'Bookmark not found';
export const BOOKMARK_QUIZ_ALREADY_EXISTS_MESSAGE =
  'This quiz is already bookmarked in this collection';
export const BOOKMARK_MOVE_SAME_COLLECTION_MESSAGE =
  'Source and target collections must be different';

export const ANALYTICS_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const ANALYTICS_CACHE_PREFIX = 'bookmark:collection:';

export const BOOKMARK_SEARCH_MIN_LENGTH = 3;
export const BOOKMARK_SEARCH_MAX_LENGTH = 64;
export const BOOKMARK_BULK_MAX_ITEMS = 100;
export const BOOKMARK_DEFAULT_PAGE_LIMIT = 10;
