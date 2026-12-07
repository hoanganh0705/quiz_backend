import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import {
  BOOKMARK_REPOSITORY_PORT,
  type BookmarkRepositoryPort,
  type RecentBookmarkRow,
  type RecentBookmarkCursor,
  type BookmarkStatusRow,
  type BookmarkSearchResult,
  type UserBookmarkStatsRow,
} from './ports/bookmark-repository.port';
import {
  BOOKMARK_COLLECTION_REPOSITORY_PORT,
  type BookmarkCollectionRepositoryPort,
} from './ports/bookmark-collection-repository.port';
import type { BookmarkCollectionAnalytics } from './types/bookmark-collection-analytics';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import {
  BookmarkCollectionNotFoundError,
  BookmarkValidationError,
  CollectionForbiddenError,
} from './errors';
import {
  ANALYTICS_CACHE_PREFIX,
  ANALYTICS_CACHE_TTL_MS,
  BOOKMARK_DEFAULT_PAGE_LIMIT,
  COLLECTION_FORBIDDEN_MESSAGE,
} from '../bookmark.constants';
import { stampedeProtectedGetOrSet } from '@/common/cache/stampede-cache.util';
import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import type { CacheProvider } from '@/common/ports/cache.provider';
import {
  BOOKMARK_DOMAIN_EVENT_BUS,
  type BookmarkDomainEventBusPort,
} from './events/bookmark-domain-event-bus.port';
import {
  BookmarkAddedEvent,
  BookmarkCollectionUpdatedEvent,
  BookmarkRemovedEvent,
} from './events/bookmark-domain.events';
import {
  sliceWithCursor,
  SEARCH_MAX_LENGTH,
  SEARCH_MIN_LENGTH,
} from './bookmark-cursor-pagination';

/**
 * BookmarkQueryService — Read operations for the Bookmark aggregate.
 *
 * Responsibilities:
 *  - List collections for a user
 *  - Get bookmark status for a quiz
 *  - Search and paginate bookmarks
 *  - Fetch collection analytics
 */
@Injectable()
export class BookmarkQueryService implements OnModuleInit, OnModuleDestroy {
  private unsubscribe?: () => void;
  private readonly pendingInvalidations = new Set<string>();

  constructor(
    @Inject(BOOKMARK_REPOSITORY_PORT)
    private readonly bookmarkRepository: BookmarkRepositoryPort,
    @Inject(BOOKMARK_COLLECTION_REPOSITORY_PORT)
    private readonly collectionRepository: BookmarkCollectionRepositoryPort,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @InjectPinoLogger(BookmarkQueryService.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(BOOKMARK_DOMAIN_EVENT_BUS)
    private readonly eventBus?: BookmarkDomainEventBusPort,
  ) {}

  onModuleInit(): void {
    if (!this.eventBus) return;

    this.unsubscribe = this.eventBus.subscribe((event) => {
      if (
        event instanceof BookmarkAddedEvent ||
        event instanceof BookmarkRemovedEvent ||
        event instanceof BookmarkCollectionUpdatedEvent
      ) {
        this.scheduleAnalyticsInvalidation(event.collectionId);
      }
    });
  }

  onModuleDestroy(): void {
    try {
      this.unsubscribe?.();
    } catch {
      // Ignore unsubscribe errors during shutdown.
    }
    this.unsubscribe = undefined;
    this.pendingInvalidations.clear();
  }

  private scheduleAnalyticsInvalidation(collectionId: string): void {
    if (this.pendingInvalidations.has(collectionId)) {
      return;
    }
    this.pendingInvalidations.add(collectionId);
    queueMicrotask(() => {
      this.pendingInvalidations.delete(collectionId);
      this.invalidateAnalyticsForCollection(collectionId).catch((error) => {
        this.logger.warn({
          event: 'bookmark_analytics_invalidation_failed',
          collectionId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    });
  }

  private async invalidateAnalyticsForCollection(collectionId: string): Promise<void> {
    const pattern = `${ANALYTICS_CACHE_PREFIX}${collectionId}:analytics:*`;
    await this.cache.unlinkByPattern(pattern);
    this.logger.debug({
      event: 'bookmark_analytics_cache_invalidated',
      collectionId,
      pattern,
    });
  }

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

  async getCollectionAnalytics(
    collectionId: string,
    user: JwtPayload,
  ): Promise<BookmarkCollectionAnalytics> {
    await this.verifyCollectionOwnership(collectionId, user);

    const cacheKey = this.buildAnalyticsCacheKey(collectionId, user);
    const loadFromDb = async (): Promise<BookmarkCollectionAnalytics> => {
      const analytics = await this.bookmarkRepository.getCollectionAnalytics(collectionId);
      if (!analytics) {
        throw new BookmarkCollectionNotFoundError();
      }
      return analytics;
    };

    if (typeof this.cache.getOrSetWithStampedeProtection === 'function') {
      try {
        return await stampedeProtectedGetOrSet(
          this.cache,
          cacheKey,
          ANALYTICS_CACHE_TTL_MS,
          loadFromDb,
        );
      } catch (error) {
        if (error instanceof BookmarkCollectionNotFoundError) {
          throw error;
        }
        this.logger.warn({
          event: 'analytics_cache_stampede_fallback',
          collectionId,
          error: error instanceof Error ? error.message : String(error),
        });
        return loadFromDb();
      }
    }

    try {
      const cached = await this.cache.get(cacheKey);
      if (cached) {
        this.logger.debug({ event: 'analytics_cache_hit', collectionId });
        return JSON.parse(cached) as BookmarkCollectionAnalytics;
      }
    } catch (error) {
      this.logger.warn({
        event: 'analytics_cache_read_failed',
        collectionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    this.logger.debug({ event: 'analytics_cache_miss', collectionId });
    const analytics = await loadFromDb();

    try {
      await this.cache.set(cacheKey, JSON.stringify(analytics), ANALYTICS_CACHE_TTL_MS);
    } catch (error) {
      this.logger.warn({
        event: 'analytics_cache_write_failed',
        collectionId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return analytics;
  }

  private buildAnalyticsCacheKey(collectionId: string, user: JwtPayload): string {
    const tenant = user.role === 'admin' ? `admin:${user.sub}` : `user:${user.sub}`;
    return `${ANALYTICS_CACHE_PREFIX}${collectionId}:analytics:${tenant}`;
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
