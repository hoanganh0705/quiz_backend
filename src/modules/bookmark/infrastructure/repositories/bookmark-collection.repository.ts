import { Inject, Injectable } from '@nestjs/common';

import { and, eq, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { bookmarkCollections, bookmarkedQuizzes, quizzes } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  BookmarkCollectionRepositoryPort,
  BookmarkCollectionRow,
  BookmarkCollectionWithCountRow,
} from '../../domain/ports/bookmark-collection-repository.port';

@Injectable()
export class BookmarkCollectionRepository implements BookmarkCollectionRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getCollectionById(collectionId: string): Promise<BookmarkCollectionRow | null> {
    const [row] = await this.db
      .select({
        collectionId: bookmarkCollections.collectionId,
        userId: bookmarkCollections.userId,
        name: bookmarkCollections.name,
        description: bookmarkCollections.description,
        createdAt: bookmarkCollections.createdAt,
        updatedAt: bookmarkCollections.updatedAt,
      })
      .from(bookmarkCollections)
      .where(eq(bookmarkCollections.collectionId, collectionId))
      .limit(1);

    return row ?? null;
  }

  async listCollectionsByUser(userId: string): Promise<BookmarkCollectionWithCountRow[]> {
    const rows = await this.db
      .select({
        collectionId: bookmarkCollections.collectionId,
        userId: bookmarkCollections.userId,
        name: bookmarkCollections.name,
        description: bookmarkCollections.description,
        createdAt: bookmarkCollections.createdAt,
        updatedAt: bookmarkCollections.updatedAt,
        quizCount: sql<number>`count(${quizzes.quizId})::int`.as('quiz_count'),
      })
      .from(bookmarkCollections)
      .leftJoin(
        bookmarkedQuizzes,
        eq(bookmarkCollections.collectionId, bookmarkedQuizzes.collectionId),
      )
      .leftJoin(
        quizzes,
        and(eq(bookmarkedQuizzes.quizId, quizzes.quizId), notDeleted(quizzes.deletedAt)),
      )
      .where(eq(bookmarkCollections.userId, userId))
      .groupBy(bookmarkCollections.collectionId)
      .orderBy(bookmarkCollections.createdAt);

    return rows;
  }

  async countCollectionsByUser(userId: string): Promise<number> {
    const [row] = await this.db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(bookmarkCollections)
      .where(eq(bookmarkCollections.userId, userId));

    return row?.count ?? 0;
  }

  async createCollection(params: {
    userId: string;
    name: string;
    description: string | null;
    nowIso: string;
  }): Promise<BookmarkCollectionRow> {
    const [created] = await this.db
      .insert(bookmarkCollections)
      .values({
        userId: params.userId,
        name: params.name,
        description: params.description,
        createdAt: params.nowIso,
        updatedAt: params.nowIso,
      })
      .returning({
        collectionId: bookmarkCollections.collectionId,
        userId: bookmarkCollections.userId,
        name: bookmarkCollections.name,
        description: bookmarkCollections.description,
        createdAt: bookmarkCollections.createdAt,
        updatedAt: bookmarkCollections.updatedAt,
      });

    return created;
  }

  async updateCollection(params: {
    collectionId: string;
    name?: string;
    description?: string | null;
    nowIso: string;
  }): Promise<BookmarkCollectionRow | null> {
    const setValues: Record<string, unknown> = { updatedAt: params.nowIso };

    if (params.name !== undefined) {
      setValues['name'] = params.name;
    }

    if (params.description !== undefined) {
      setValues['description'] = params.description;
    }

    const [updated] = await this.db
      .update(bookmarkCollections)
      .set(setValues)
      .where(eq(bookmarkCollections.collectionId, params.collectionId))
      .returning({
        collectionId: bookmarkCollections.collectionId,
        userId: bookmarkCollections.userId,
        name: bookmarkCollections.name,
        description: bookmarkCollections.description,
        createdAt: bookmarkCollections.createdAt,
        updatedAt: bookmarkCollections.updatedAt,
      });

    return updated ?? null;
  }

  async deleteCollection(collectionId: string): Promise<{ bookmarkId: string; quizId: string }[]> {
    return this.db.transaction(async (tx) => {
      const removed = await tx
        .delete(bookmarkedQuizzes)
        .where(eq(bookmarkedQuizzes.collectionId, collectionId))
        .returning({
          bookmarkId: bookmarkedQuizzes.bookmarkId,
          quizId: bookmarkedQuizzes.quizId,
        });

      await tx
        .delete(bookmarkCollections)
        .where(eq(bookmarkCollections.collectionId, collectionId));

      return removed;
    });
  }
}
