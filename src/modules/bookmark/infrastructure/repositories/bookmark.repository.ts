import { Inject, Injectable } from '@nestjs/common';
import { and, count, desc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  bookmarkCollections,
  bookmarkedQuizzes,
  categories,
  quizzes,
} from '@/core/database/schema';
import { notDeleted } from '@/common/database/soft-delete.helper';
import type {
  BookmarkedQuizRow,
  BookmarkedQuizDetailRow,
  BookmarkRepositoryPort,
  UserBookmarkStatsRow,
  BookmarkStatusRow,
  SearchBookmarkRow,
  RecentBookmarkRow,
  BulkBookmarkMutationRow,
} from '@/modules/bookmark/domain/ports';
import { BookmarkNotFoundError } from '@/modules/bookmark/domain/errors';
import { BOOKMARK_NOT_FOUND_MESSAGE } from '@/modules/bookmark/bookmark.constants';
import {
  buildBookmarkCursorCondition,
  buildSafeSearchPattern,
} from '@/modules/bookmark/domain/bookmark-cursor-pagination';

@Injectable()
export class BookmarkRepository implements BookmarkRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getBookmarkedQuiz(collectionId: string, quizId: string): Promise<BookmarkedQuizRow | null> {
    const [row] = await this.db
      .select({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        collectionId: bookmarkedQuizzes.collectionId,
        quizId: bookmarkedQuizzes.quizId,
        notes: bookmarkedQuizzes.notes,
        bookmarkedAt: bookmarkedQuizzes.bookmarkedAt,
        updatedAt: bookmarkedQuizzes.updatedAt,
      })
      .from(bookmarkedQuizzes)
      .where(
        and(eq(bookmarkedQuizzes.collectionId, collectionId), eq(bookmarkedQuizzes.quizId, quizId)),
      )
      .limit(1);

    return row ?? null;
  }

  async listBookmarksInCollection(collectionId: string): Promise<BookmarkedQuizDetailRow[]> {
    const rows = await this.db
      .select({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        collectionId: bookmarkedQuizzes.collectionId,
        quizId: bookmarkedQuizzes.quizId,
        notes: bookmarkedQuizzes.notes,
        bookmarkedAt: bookmarkedQuizzes.bookmarkedAt,
        updatedAt: bookmarkedQuizzes.updatedAt,
        quizTitle: quizzes.title,
        quizSlug: quizzes.slug,
        quizImageUrl: quizzes.imageUrl,
        quizIsFeatured: quizzes.isFeatured,
        quizPublishedVersionId: quizzes.publishedVersionId,
      })
      .from(bookmarkedQuizzes)
      .innerJoin(quizzes, eq(bookmarkedQuizzes.quizId, quizzes.quizId))
      .where(and(eq(bookmarkedQuizzes.collectionId, collectionId), notDeleted(quizzes.deletedAt)))
      .orderBy(bookmarkedQuizzes.bookmarkedAt);

    return rows;
  }

  async getBookmarkStatus(userId: string, quizId: string): Promise<BookmarkStatusRow> {
    const collections = await this.db
      .select({
        collectionId: bookmarkCollections.collectionId,
        name: bookmarkCollections.name,
      })
      .from(bookmarkCollections)
      .innerJoin(
        bookmarkedQuizzes,
        eq(bookmarkCollections.collectionId, bookmarkedQuizzes.collectionId),
      )
      .innerJoin(quizzes, eq(bookmarkedQuizzes.quizId, quizzes.quizId))
      .where(
        and(
          eq(bookmarkCollections.userId, userId),
          eq(bookmarkedQuizzes.quizId, quizId),
          notDeleted(quizzes.deletedAt),
        ),
      )
      .orderBy(bookmarkCollections.name)
      .limit(100);

    return {
      bookmarked: collections.length > 0,
      collections,
    };
  }

  async listRecentBookmarks(params: {
    userId: string;
    limit: number;
    cursor?: { bookmarkedAt: string; bookmarkId: string } | null;
  }): Promise<RecentBookmarkRow[]> {
    const cursorCondition = buildBookmarkCursorCondition(params.cursor);
    const baseCondition = eq(bookmarkCollections.userId, params.userId);
    const whereClause = cursorCondition ? and(baseCondition, cursorCondition) : baseCondition;

    const rows = await this.db
      .select({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        quizId: bookmarkedQuizzes.quizId,
        title: quizzes.title,
        slug: quizzes.slug,
        imageUrl: quizzes.imageUrl,
        collectionId: bookmarkCollections.collectionId,
        collectionName: bookmarkCollections.name,
        bookmarkedAt: bookmarkedQuizzes.bookmarkedAt,
      })
      .from(bookmarkedQuizzes)
      .innerJoin(
        bookmarkCollections,
        eq(bookmarkedQuizzes.collectionId, bookmarkCollections.collectionId),
      )
      .innerJoin(quizzes, eq(bookmarkedQuizzes.quizId, quizzes.quizId))
      .where(and(whereClause, notDeleted(quizzes.deletedAt)))
      .orderBy(desc(bookmarkedQuizzes.bookmarkedAt), desc(bookmarkedQuizzes.bookmarkId))
      .limit(params.limit + 1);

    return rows;
  }

  async searchBookmarks(params: {
    userId: string;
    query: string;
    limit: number;
    cursor?: { bookmarkedAt: string; bookmarkId: string } | null;
  }): Promise<SearchBookmarkRow[]> {
    const cursorCondition = buildBookmarkCursorCondition(params.cursor);

    const searchPattern = buildSafeSearchPattern(params.query);
    const searchCondition = sql`(
      ${quizzes.title} ILIKE ${searchPattern} ESCAPE '\\'
      OR ${quizzes.slug} ILIKE ${searchPattern} ESCAPE '\\'
    )`;
    const ownershipCondition = eq(bookmarkCollections.userId, params.userId);

    const whereClause = cursorCondition
      ? and(ownershipCondition, searchCondition, cursorCondition)
      : and(ownershipCondition, searchCondition);

    const rows = await this.db
      .select({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        quizId: bookmarkedQuizzes.quizId,
        title: quizzes.title,
        slug: quizzes.slug,
        imageUrl: quizzes.imageUrl,
        collectionId: bookmarkCollections.collectionId,
        collectionName: bookmarkCollections.name,
        bookmarkedAt: bookmarkedQuizzes.bookmarkedAt,
      })
      .from(bookmarkedQuizzes)
      .innerJoin(
        bookmarkCollections,
        eq(bookmarkedQuizzes.collectionId, bookmarkCollections.collectionId),
      )
      .innerJoin(quizzes, eq(bookmarkedQuizzes.quizId, quizzes.quizId))
      .where(and(whereClause, notDeleted(quizzes.deletedAt)))
      .orderBy(desc(bookmarkedQuizzes.bookmarkedAt), desc(bookmarkedQuizzes.bookmarkId))
      .limit(params.limit + 1);

    return rows;
  }

  async addQuizToCollection(params: {
    collectionId: string;
    quizId: string;
    notes: string | null;
    nowIso: string;
  }): Promise<BookmarkedQuizRow> {
    const [created] = await this.db
      .insert(bookmarkedQuizzes)
      .values({
        collectionId: params.collectionId,
        quizId: params.quizId,
        notes: params.notes,
        bookmarkedAt: params.nowIso,
        updatedAt: params.nowIso,
      })
      .returning({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        collectionId: bookmarkedQuizzes.collectionId,
        quizId: bookmarkedQuizzes.quizId,
        notes: bookmarkedQuizzes.notes,
        bookmarkedAt: bookmarkedQuizzes.bookmarkedAt,
        updatedAt: bookmarkedQuizzes.updatedAt,
      });

    return created;
  }

  async addBookmarksBulk(params: {
    userId: string;
    collectionId: string;
    quizIds: string[];
    nowIso: string;
  }): Promise<BulkBookmarkMutationRow[]> {
    if (params.quizIds.length === 0) {
      return [];
    }

    const activeQuizzes = await this.db
      .select({ quizId: quizzes.quizId })
      .from(quizzes)
      .where(and(inArray(quizzes.quizId, params.quizIds), notDeleted(quizzes.deletedAt)));

    const activeQuizIds = activeQuizzes.map((q) => q.quizId);
    if (activeQuizIds.length === 0) {
      return [];
    }

    const insertedRows = await this.db
      .insert(bookmarkedQuizzes)
      .values(
        activeQuizIds.map((quizId) => ({
          collectionId: params.collectionId,
          quizId,
          bookmarkedAt: params.nowIso,
          updatedAt: params.nowIso,
        })),
      )
      .onConflictDoNothing({
        target: [bookmarkedQuizzes.collectionId, bookmarkedQuizzes.quizId],
      })
      .returning({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        quizId: bookmarkedQuizzes.quizId,
      });

    return insertedRows;
  }

  async removeBookmarksBulk(params: {
    userId: string;
    collectionId: string;
    quizIds: string[];
  }): Promise<BulkBookmarkMutationRow[]> {
    if (params.quizIds.length === 0) {
      return [];
    }

    const deletedRows = await this.db
      .delete(bookmarkedQuizzes)
      .where(
        and(
          eq(bookmarkedQuizzes.collectionId, params.collectionId),
          inArray(bookmarkedQuizzes.quizId, params.quizIds),
        ),
      )
      .returning({
        bookmarkId: bookmarkedQuizzes.bookmarkId,
        quizId: bookmarkedQuizzes.quizId,
      });

    return deletedRows;
  }

  async moveBookmark(params: {
    userId: string;
    sourceCollectionId: string;
    targetCollectionId: string;
    quizId: string;
    nowIso: string;
    verifySource?: boolean;
  }): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (params.verifySource) {
        const [existing] = await tx
          .select({ bookmarkId: bookmarkedQuizzes.bookmarkId })
          .from(bookmarkedQuizzes)
          .where(
            and(
              eq(bookmarkedQuizzes.collectionId, params.sourceCollectionId),
              eq(bookmarkedQuizzes.quizId, params.quizId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new BookmarkNotFoundError(BOOKMARK_NOT_FOUND_MESSAGE);
        }
      }

      await tx
        .delete(bookmarkedQuizzes)
        .where(
          and(
            eq(bookmarkedQuizzes.collectionId, params.sourceCollectionId),
            eq(bookmarkedQuizzes.quizId, params.quizId),
          ),
        );

      await tx.insert(bookmarkedQuizzes).values({
        collectionId: params.targetCollectionId,
        quizId: params.quizId,
        bookmarkedAt: params.nowIso,
        updatedAt: params.nowIso,
      });
    });
  }

  async removeBookmark(collectionId: string, quizId: string): Promise<void> {
    await this.db
      .delete(bookmarkedQuizzes)
      .where(
        and(eq(bookmarkedQuizzes.collectionId, collectionId), eq(bookmarkedQuizzes.quizId, quizId)),
      );
  }

  async updateBookmark(params: {
    collectionId: string;
    quizId: string;
    notes: string | null;
    nowIso: string;
  }): Promise<BookmarkedQuizRow> {
    const [updated] = await this.db
      .update(bookmarkedQuizzes)
      .set({ notes: params.notes, updatedAt: params.nowIso })
      .where(
        and(
          eq(bookmarkedQuizzes.collectionId, params.collectionId),
          eq(bookmarkedQuizzes.quizId, params.quizId),
        ),
      )
      .returning();

    return updated;
  }

  async getUserBookmarkStats(userId: string): Promise<UserBookmarkStatsRow> {
    const [summary, favoriteCategory] = await Promise.all([
      this.db
        .select({
          totalCollections: sql<number>`COUNT(DISTINCT ${bookmarkCollections.collectionId})::int`,
          totalBookmarks: count(bookmarkedQuizzes.bookmarkId),
        })
        .from(bookmarkCollections)
        .leftJoin(
          bookmarkedQuizzes,
          eq(bookmarkCollections.collectionId, bookmarkedQuizzes.collectionId),
        )
        .where(eq(bookmarkCollections.userId, userId)),
      this.db
        .select({
          categoryId: categories.categoryId,
          name: categories.name,
          slug: categories.slug,
        })
        .from(bookmarkCollections)
        .innerJoin(
          bookmarkedQuizzes,
          eq(bookmarkCollections.collectionId, bookmarkedQuizzes.collectionId),
        )
        .innerJoin(quizzes, eq(bookmarkedQuizzes.quizId, quizzes.quizId))
        .innerJoin(categories, eq(quizzes.categoryId, categories.categoryId))
        .where(
          and(
            eq(bookmarkCollections.userId, userId),
            notDeleted(quizzes.deletedAt),
            notDeleted(categories.deletedAt),
          ),
        )
        .groupBy(categories.categoryId, categories.name, categories.slug)
        .orderBy(desc(count()), categories.name)
        .limit(1),
    ]);

    const summaryRow = summary[0];
    const categoryRow = favoriteCategory[0];

    return {
      totalCollections: Number(summaryRow?.totalCollections ?? 0),
      totalBookmarks: Number(summaryRow?.totalBookmarks ?? 0),
      favoriteCategory: categoryRow
        ? {
            categoryId: categoryRow.categoryId,
            name: categoryRow.name,
            slug: categoryRow.slug,
          }
        : null,
    };
  }
}
