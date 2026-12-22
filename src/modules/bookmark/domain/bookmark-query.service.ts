import { Inject, Injectable } from '@nestjs/common';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import {
  BOOKMARK_DEFAULT_PAGE_LIMIT,
  COLLECTION_FORBIDDEN_MESSAGE,
} from '../bookmark.constants';
import {
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
  sliceWithCursor,
} from './bookmark-cursor-pagination';
import {
  BookmarkCollectionNotFoundError,
  BookmarkValidationError,
  CollectionForbiddenError,
} from './errors';
import {
  BOOKMARK_COLLECTION_REPOSITORY_PORT,
  type BookmarkCollectionRepositoryPort,
} from './ports/bookmark-collection-repository.port';
import {
  BOOKMARK_REPOSITORY_PORT,
  type BookmarkRepositoryPort,
  type BookmarkSearchResult,
  type BookmarkStatusRow,
  type RecentBookmarkCursor,
  type RecentBookmarkRow,
  type UserBookmarkStatsRow,
} from './ports/bookmark-repository.port';

/**
 * BookmarkQueryService — Read operations for the Bookmark aggregate.
 *
 * Responsibilities:
 *  - List collections for a user
 *  - Get bookmark status for a quiz
 *  - Search and paginate bookmarks
 */
@Injectable()
export class BookmarkQueryService {
  constructor(
    @Inject(BOOKMARK_REPOSITORY_PORT)
    private readonly bookmarkRepository: BookmarkRepositoryPort,
    @Inject(BOOKMARK_COLLECTION_REPOSITORY_PORT)
    private readonly collectionRepository: BookmarkCollectionRepositoryPort,
  ) {}

  async listCollections(user: JwtPayload) {
    return this.collectionRepository.listCollectionsByUser(user.sub);
  }

  async getBookmarkStatus(user: JwtPayload, quizId: string): Promise<BookmarkStatusRow> {
    return this.bookmarkRepository.getBookmarkStatus(user.sub, quizId);
  }

  async searchBookmarks(
    userId: string,
    query: { query: string; limit?: number; cursor?: RecentBookmarkCursor | null },
  ): Promise<BookmarkSearchResult> {
    const trimmed = query.query.trim();
    if (trimmed.length < SEARCH_MIN_LENGTH) {
      throw new BookmarkValidationError(
        `Search query must be at least ${SEARCH_MIN_LENGTH} characters`,
      );
    }
    if (trimmed.length > SEARCH_MAX_LENGTH) {
      throw new BookmarkValidationError(
        `Search query must be at most ${SEARCH_MAX_LENGTH} characters`,
      );
    }

    const limit = query.limit ?? BOOKMARK_DEFAULT_PAGE_LIMIT;
    const cursor = query.cursor ?? null;

    const rows = await this.bookmarkRepository.searchBookmarks({
      userId,
      query: trimmed,
      limit,
      cursor,
    });

    const { items, hasNextPage, nextCursor } = sliceWithCursor(rows, limit);

    return {
      items,
      limit,
      hasNextPage,
      nextCursor,
    };
  }

  async listBookmarksInCollection(collectionId: string, user: JwtPayload) {
    await this.verifyCollectionOwnership(collectionId, user);
    return this.bookmarkRepository.listBookmarksInCollection(collectionId);
  }

  async getRecentBookmarks(
    userId: string,
    query: { limit?: number; cursor?: RecentBookmarkCursor | null },
  ): Promise<{
    items: RecentBookmarkRow[];
    limit: number;
    hasNextPage: boolean;
    nextCursor: RecentBookmarkCursor | null;
  }> {
    const limit = query.limit ?? BOOKMARK_DEFAULT_PAGE_LIMIT;
    const cursor = query.cursor ?? null;

    const rows = await this.bookmarkRepository.listRecentBookmarks({
      userId,
      limit,
      cursor,
    });

    const { items, hasNextPage, nextCursor } = sliceWithCursor(rows, limit);

    return {
      items,
      limit,
      hasNextPage,
      nextCursor,
    };
  }

  async getMyBookmarkStats(user: JwtPayload): Promise<UserBookmarkStatsRow> {
    return this.bookmarkRepository.getUserBookmarkStats(user.sub);
  }

  private async verifyCollectionOwnership(collectionId: string, user: JwtPayload): Promise<void> {
    const collection = await this.collectionRepository.getCollectionById(collectionId);
    if (!collection) {
      throw new BookmarkCollectionNotFoundError();
    }
    if (collection.userId !== user.sub && user.role !== 'admin') {
      throw new CollectionForbiddenError(COLLECTION_FORBIDDEN_MESSAGE);
    }
  }
}
