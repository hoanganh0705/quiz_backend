import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { isPostgresForeignKeyViolation, resolvePgError } from '@/common/utils/db-error.util';
import {
  BOOKMARK_REPOSITORY_PORT,
  type BookmarkRepositoryPort,
} from './ports/bookmark-repository.port';
import {
  BOOKMARK_COLLECTION_REPOSITORY_PORT,
  type BookmarkCollectionRepositoryPort,
  type BookmarkCollectionRow,
} from './ports/bookmark-collection-repository.port';
import { QUIZ_REPOSITORY_PORT } from '@/modules/quiz/domain/ports';
import { QuizNotFoundError } from '@/modules/quiz/domain/errors';
import { EntitlementService } from '@/modules/vip/application/entitlement.service';
import { VipRequiredCollectionLimitError } from '@/modules/vip/domain/errors/vip-domain.errors';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import {
  BookmarkCollectionNotFoundError,
  CollectionForbiddenError,
  CollectionConflictError,
  BookmarkNotFoundError,
  BookmarkConflictError,
  BookmarkValidationError,
} from './errors';
import {
  BOOKMARK_NOT_FOUND_MESSAGE,
  BOOKMARK_QUIZ_ALREADY_EXISTS_MESSAGE,
  BOOKMARK_MOVE_SAME_COLLECTION_MESSAGE,
  COLLECTION_NOT_FOUND_MESSAGE,
  COLLECTION_FORBIDDEN_MESSAGE,
  COLLECTION_NAME_CONFLICT_MESSAGE,
} from '../bookmark.constants';
import {
  BOOKMARK_DOMAIN_EVENT_BUS,
  type BookmarkDomainEventBusPort,
} from './events/bookmark-domain-event-bus.port';
import {
  BookmarkAddedEvent,
  BookmarkCollectionUpdatedEvent,
  BookmarkRemovedEvent,
} from './events/bookmark-domain.events';

/**
 * BookmarkCommandService — Mutation operations for the Bookmark aggregate.
 *
 * Responsibilities:
 *  - Create, update, delete bookmark collections
 *  - Add and remove bookmarks
 *  - Move bookmarks between collections
 *  - Enforce business rules and authorization
 *  - Emit domain events after successful state transitions
 */
@Injectable()
export class BookmarkCommandService {
  constructor(
    @Inject(BOOKMARK_REPOSITORY_PORT)
    private readonly bookmarkRepository: BookmarkRepositoryPort,
    @Inject(BOOKMARK_COLLECTION_REPOSITORY_PORT)
    private readonly collectionRepository: BookmarkCollectionRepositoryPort,
    @Inject(QUIZ_REPOSITORY_PORT)
    private readonly quizRepository: {
      getActiveQuizRecordById: (quizId: string) => Promise<{ quizId: string } | null>;
    },
    @Inject(BOOKMARK_DOMAIN_EVENT_BUS)
    private readonly eventBus: BookmarkDomainEventBusPort,
    @InjectPinoLogger(BookmarkCommandService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly entitlementService?: EntitlementService,
  ) {}

  private async getOwnedCollectionOrThrow(
    collectionId: string,
    user: JwtPayload,
  ): Promise<BookmarkCollectionRow> {
    const collection = await this.collectionRepository.getCollectionById(collectionId);

    if (!collection) {
      throw new BookmarkCollectionNotFoundError(COLLECTION_NOT_FOUND_MESSAGE);
    }

    if (collection.userId !== user.sub && user.role !== 'admin') {
      throw new CollectionForbiddenError(COLLECTION_FORBIDDEN_MESSAGE);
    }

    return collection;
  }

  private assertBulkInputValid(quizIds: unknown, op: string): asserts quizIds is string[] {
    if (!Array.isArray(quizIds)) {
      throw new BookmarkValidationError(`${op} requires an array of quizIds`);
    }
    if (quizIds.length === 0) {
      throw new BookmarkValidationError(`${op} requires at least one quizId`);
    }
    if (quizIds.length > 100) {
      throw new BookmarkValidationError(`${op} cannot process more than 100 quizIds per request`);
    }
    if (!quizIds.every((id) => typeof id === 'string' && id.length > 0)) {
      throw new BookmarkValidationError(`${op} received empty or non-string quizIds`);
    }
  }

  async createCollection(user: JwtPayload, name: string, description: string | null | undefined) {
    if (this.entitlementService) {
      const { limits } = await this.entitlementService.getUserEntitlement(user.sub);
      if (limits.maxBookmarkCollections !== null) {
        const existingCount = await this.collectionRepository.countCollectionsByUser(user.sub);
        if (existingCount >= limits.maxBookmarkCollections) {
          throw new VipRequiredCollectionLimitError(limits.maxBookmarkCollections);
        }
      }
    }

    const nowIso = new Date().toISOString();

    try {
      const collection = await this.collectionRepository.createCollection({
        userId: user.sub,
        name,
        description: description ?? null,
        nowIso,
      });

      this.logger.info({
        event: 'collection_created',
        collectionId: collection.collectionId,
        userId: user.sub,
      });

      return collection;
    } catch (error) {
      const pgError = resolvePgError(error);
      if (pgError.code === '23505' && pgError.constraint === 'uq_bookmark_collections_user_name') {
        this.logger.warn({ event: 'collection_create_name_conflict', userId: user.sub, name });
        throw new CollectionConflictError(COLLECTION_NAME_CONFLICT_MESSAGE);
      }
      throw error;
    }
  }

  async updateCollection(
    collectionId: string,
    user: JwtPayload,
    name: string | undefined,
    description: string | null | undefined,
  ) {
    await this.getOwnedCollectionOrThrow(collectionId, user);

    const nowIso = new Date().toISOString();

    try {
      const updated = await this.collectionRepository.updateCollection({
        collectionId,
        name,
        description,
        nowIso,
      });

      if (!updated) {
        throw new BookmarkCollectionNotFoundError(COLLECTION_NOT_FOUND_MESSAGE);
      }

      this.logger.info({
        event: 'collection_updated',
        collectionId,
        userId: user.sub,
      });

      this.eventBus.emitCollectionUpdated(
        new BookmarkCollectionUpdatedEvent(collectionId, user.sub, nowIso),
      );

      return updated;
    } catch (error) {
      if (error instanceof BookmarkCollectionNotFoundError) {
        throw error;
      }
      const pgError = resolvePgError(error);
      if (pgError.code === '23505' && pgError.constraint === 'uq_bookmark_collections_user_name') {
        this.logger.warn({ event: 'collection_update_name_conflict', userId: user.sub, name });
        throw new CollectionConflictError(COLLECTION_NAME_CONFLICT_MESSAGE);
      }
      throw error;
    }
  }

  async deleteCollection(collectionId: string, user: JwtPayload) {
    await this.getOwnedCollectionOrThrow(collectionId, user);

    const nowIso = new Date().toISOString();
    const removedBookmarks = await this.collectionRepository.deleteCollection(collectionId);

    for (const row of removedBookmarks) {
      this.eventBus.emitBookmarkRemoved(
        new BookmarkRemovedEvent(row.bookmarkId, collectionId, row.quizId, user.sub, nowIso),
      );
    }

    this.eventBus.emitCollectionUpdated(
      new BookmarkCollectionUpdatedEvent(collectionId, user.sub, nowIso),
    );

    this.logger.info({
      event: 'collection_deleted',
      collectionId,
      userId: user.sub,
      removedBookmarksCount: removedBookmarks.length,
    });
  }

  async addBookmark(
    collectionId: string,
    quizId: string,
    notes: string | null | undefined,
    user: JwtPayload,
  ) {
    const nowIso = new Date().toISOString();

    await this.getOwnedCollectionOrThrow(collectionId, user);

    const quiz = await this.quizRepository.getActiveQuizRecordById(quizId);
    if (!quiz) {
      throw new QuizNotFoundError();
    }

    try {
      const bookmark = await this.bookmarkRepository.addQuizToCollection({
        collectionId,
        quizId,
        notes: notes ?? null,
        nowIso,
      });

      this.logger.info({
        event: 'quiz_bookmarked',
        collectionId,
        quizId,
        userId: user.sub,
      });

      this.eventBus.emitBookmarkAdded(
        new BookmarkAddedEvent(bookmark.bookmarkId, collectionId, quizId, user.sub, nowIso),
      );

      return bookmark;
    } catch (error) {
      const pgError = resolvePgError(error);
      if (isPostgresForeignKeyViolation(error)) {
        if (pgError.constraint === 'bookmarked_quizzes_quiz_id_fkey') {
          throw new QuizNotFoundError();
        }
        this.logger.warn({
          event: 'add_bookmark_collection_deleted',
          collectionId,
          quizId,
          userId: user.sub,
        });
        throw new BookmarkCollectionNotFoundError(
          'Collection was deleted while processing this request. Please retry.',
        );
      }
      if (pgError.code === '23505' && pgError.constraint === 'uq_bookmarked_quizzes_pair') {
        this.logger.warn({
          event: 'bookmark_duplicate',
          collectionId,
          quizId,
          userId: user.sub,
        });
        throw new BookmarkConflictError(BOOKMARK_QUIZ_ALREADY_EXISTS_MESSAGE);
      }
      throw error;
    }
  }

  async addBookmarksBulk(
    user: JwtPayload,
    collectionId: string,
    quizIds: string[],
  ): Promise<number> {
    this.assertBulkInputValid(quizIds, 'addBookmarksBulk');

    await this.getOwnedCollectionOrThrow(collectionId, user);

    const uniqueQuizIds = [...new Set(quizIds)];
    if (uniqueQuizIds.length === 0) {
      return 0;
    }

    const nowIso = new Date().toISOString();
    let addedRows: Awaited<ReturnType<BookmarkRepositoryPort['addBookmarksBulk']>>;

    try {
      addedRows = await this.bookmarkRepository.addBookmarksBulk({
        userId: user.sub,
        collectionId,
        quizIds: uniqueQuizIds,
        nowIso,
      });
    } catch (error) {
      const pgError = resolvePgError(error);
      if (isPostgresForeignKeyViolation(error)) {
        if (pgError.constraint === 'bookmarked_quizzes_quiz_id_fkey') {
          throw new QuizNotFoundError();
        }
        this.logger.warn({
          event: 'bulk_add_bookmarks_collection_deleted',
          collectionId,
          userId: user.sub,
          requestedCount: quizIds.length,
        });
        throw new BookmarkCollectionNotFoundError(
          'Collection was deleted while processing this request. Please retry.',
        );
      }
      throw error;
    }

    for (const row of addedRows) {
      this.eventBus.emitBookmarkAdded(
        new BookmarkAddedEvent(row.bookmarkId, collectionId, row.quizId, user.sub, nowIso),
      );
    }

    this.logger.info({
      event: 'bulk_bookmarks_added',
      collectionId,
      userId: user.sub,
      requestedCount: quizIds.length,
      uniqueCount: uniqueQuizIds.length,
      addedCount: addedRows.length,
    });

    return addedRows.length;
  }

  async removeBookmarksBulk(
    user: JwtPayload,
    collectionId: string,
    quizIds: string[],
  ): Promise<number> {
    this.assertBulkInputValid(quizIds, 'removeBookmarksBulk');

    await this.getOwnedCollectionOrThrow(collectionId, user);

    const uniqueQuizIds = [...new Set(quizIds)];
    if (uniqueQuizIds.length === 0) {
      return 0;
    }

    const nowIso = new Date().toISOString();
    const removedRows = await this.bookmarkRepository.removeBookmarksBulk({
      userId: user.sub,
      collectionId,
      quizIds: uniqueQuizIds,
    });

    for (const row of removedRows) {
      this.eventBus.emitBookmarkRemoved(
        new BookmarkRemovedEvent(row.bookmarkId, collectionId, row.quizId, user.sub, nowIso),
      );
    }

    this.logger.info({
      event: 'bulk_bookmarks_removed',
      collectionId,
      userId: user.sub,
      requestedCount: quizIds.length,
      uniqueCount: uniqueQuizIds.length,
      removedCount: removedRows.length,
    });

    return removedRows.length;
  }

  async removeBookmark(collectionId: string, quizId: string, user: JwtPayload) {
    await this.getOwnedCollectionOrThrow(collectionId, user);

    const existing = await this.bookmarkRepository.getBookmarkedQuiz(collectionId, quizId);
    if (!existing) {
      throw new BookmarkNotFoundError(BOOKMARK_NOT_FOUND_MESSAGE);
    }

    const nowIso = new Date().toISOString();

    await this.bookmarkRepository.removeBookmark(collectionId, quizId);

    this.logger.info({
      event: 'quiz_unbookmarked',
      collectionId,
      quizId,
      userId: user.sub,
    });

    this.eventBus.emitBookmarkRemoved(
      new BookmarkRemovedEvent(existing.bookmarkId, collectionId, quizId, user.sub, nowIso),
    );
  }

  async moveBookmark(
    userId: string,
    sourceCollectionId: string,
    targetCollectionId: string,
    quizId: string,
  ): Promise<void> {
    if (sourceCollectionId === targetCollectionId) {
      this.logger.warn({
        event: 'bookmark_move_same_collection',
        userId,
        collectionId: sourceCollectionId,
        quizId,
      });
      throw new BookmarkConflictError(BOOKMARK_MOVE_SAME_COLLECTION_MESSAGE);
    }

    const sourceCollection = await this.collectionRepository.getCollectionById(sourceCollectionId);
    if (!sourceCollection) {
      throw new BookmarkCollectionNotFoundError(COLLECTION_NOT_FOUND_MESSAGE);
    }

    if (sourceCollection.userId !== userId) {
      throw new CollectionForbiddenError(COLLECTION_FORBIDDEN_MESSAGE);
    }

    const targetCollection = await this.collectionRepository.getCollectionById(targetCollectionId);
    if (!targetCollection) {
      throw new BookmarkCollectionNotFoundError(COLLECTION_NOT_FOUND_MESSAGE);
    }

    if (targetCollection.userId !== userId) {
      throw new CollectionForbiddenError(COLLECTION_FORBIDDEN_MESSAGE);
    }

    const existingTargetBookmark = await this.bookmarkRepository.getBookmarkedQuiz(
      targetCollectionId,
      quizId,
    );
    if (existingTargetBookmark) {
      throw new BookmarkConflictError(BOOKMARK_QUIZ_ALREADY_EXISTS_MESSAGE);
    }

    const nowIso = new Date().toISOString();

    await this.bookmarkRepository.moveBookmark({
      userId,
      sourceCollectionId,
      targetCollectionId,
      quizId,
      nowIso,
      verifySource: true,
    });

    this.logger.info({
      event: 'bookmark_moved',
      userId,
      sourceCollectionId,
      targetCollectionId,
      quizId,
    });
  }

  async updateBookmark(
    collectionId: string,
    quizId: string,
    notes: string | null | undefined,
    user: JwtPayload,
  ) {
    await this.getOwnedCollectionOrThrow(collectionId, user);

    const existing = await this.bookmarkRepository.getBookmarkedQuiz(collectionId, quizId);
    if (!existing) {
      throw new BookmarkNotFoundError(BOOKMARK_NOT_FOUND_MESSAGE);
    }

    const nowIso = new Date().toISOString();
    const updated = await this.bookmarkRepository.updateBookmark({
      collectionId,
      quizId,
      notes: notes ?? null,
      nowIso,
    });

    this.logger.info({
      event: 'bookmark_updated',
      collectionId,
      quizId,
      userId: user.sub,
    });

    return updated;
  }
}
