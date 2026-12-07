import { Inject, Injectable } from '@nestjs/common';

import { and, count, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import {
  bookmarkCollections,
  bookmarkedQuizzes,
  categories,
  quizAttempts,
  quizReviews,
  quizStats,
  quizTags,
  quizVersions,
  quizzes,
  tags,
} from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  QuizAnalyticsRepositoryPort,
  QuizStatsUpsertPayload,
} from '../../domain/analytics/ports/quiz-analytics.repository-port';
import type {
  AttemptAggregation,
  CategoryAnalytics,
  CreatorAnalytics,
  PopularQuiz,
  QuizStatsRow,
  ReviewAggregation,
  TagAnalytics,
  TrendingQuiz,
} from '../../domain/analytics/types';

const UPSERT_CHUNK_SIZE = 50;

function summarizeQuizStats(stats: QuizStatsRow[], totalQuizzes: number) {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const totalAttempts = stats.reduce((sum, s) => sum + Number(s.totalAttempts), 0);
  const uniquePlayers = stats.reduce((sum, s) => sum + Number(s.totalPlayers), 0);
  const activeQuizzes = stats.filter(
    (s) => s.lastAttemptAt && s.lastAttemptAt >= thirtyDaysAgo,
  ).length;
  const totalRatingSum = stats.reduce(
    (sum, s) => sum + Number(s.avgRating) * Number(s.ratingCount),
    0,
  );
  const totalRatingCount = stats.reduce((sum, s) => sum + Number(s.ratingCount), 0);
  const averageScore =
    totalAttempts > 0
      ? stats.reduce((sum, s) => sum + Number(s.avgScorePercent) * Number(s.totalAttempts), 0) /
        totalAttempts
      : 0;

  return {
    totalQuizzes,
    activeQuizzes,
    totalAttempts,
    uniquePlayers,
    averageScore,
    averageRating: totalRatingCount > 0 ? totalRatingSum / totalRatingCount : 0,
  };
}

@Injectable()
export class QuizAnalyticsRepository implements QuizAnalyticsRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private buildUpsertValues(quizId: string, data: Partial<QuizStatsRow>) {
    return {
      quizId,
      totalAttempts: data.totalAttempts ?? 0,
      totalPlayers: data.totalPlayers ?? 0,
      avgScorePercent: data.avgScorePercent ?? '0',
      avgRating: data.avgRating ?? '0',
      ratingCount: data.ratingCount ?? 0,
      bookmarkCount: data.bookmarkCount ?? 0,
      completionRate: data.completionRate ?? '0',
      popularityScore: data.popularityScore ?? '0',
      trendingScore: data.trendingScore ?? '0',
      lastAttemptAt: data.lastAttemptAt ?? null,
      lastCalculatedAt: data.lastCalculatedAt ?? null,
    };
  }

  private buildUpsertSet(data: Partial<QuizStatsRow>) {
    return {
      totalAttempts: data.totalAttempts ?? sql`${quizStats.totalAttempts}`,
      totalPlayers: data.totalPlayers ?? sql`${quizStats.totalPlayers}`,
      avgScorePercent: data.avgScorePercent ?? sql`${quizStats.avgScorePercent}`,
      avgRating: data.avgRating ?? sql`${quizStats.avgRating}`,
      ratingCount: data.ratingCount ?? sql`${quizStats.ratingCount}`,
      bookmarkCount: data.bookmarkCount ?? sql`${quizStats.bookmarkCount}`,
      completionRate: data.completionRate ?? sql`${quizStats.completionRate}`,
      popularityScore: data.popularityScore ?? sql`${quizStats.popularityScore}`,
      trendingScore: data.trendingScore ?? sql`${quizStats.trendingScore}`,
      lastAttemptAt: data.lastAttemptAt ?? sql`${quizStats.lastAttemptAt}`,
      lastCalculatedAt: data.lastCalculatedAt ?? sql`${quizStats.lastCalculatedAt}`,
      updatedAt: new Date().toISOString(),
    };
  }

  // ─── STATS ──────────────────────────────────────────────────────────────────

  async getQuizStats(quizId: string): Promise<QuizStatsRow | null> {
    const [row] = await this.db
      .select({ stats: quizStats })
      .from(quizStats)
      .innerJoin(quizzes, eq(quizStats.quizId, quizzes.quizId))
      .where(and(eq(quizStats.quizId, quizId), notDeleted(quizzes.deletedAt)))
      .limit(1);
    return row?.stats ?? null;
  }

  async upsertQuizStats(quizId: string, data: Partial<QuizStatsRow>): Promise<void> {
    await this.db
      .insert(quizStats)
      .values(this.buildUpsertValues(quizId, data))
      .onConflictDoUpdate({
        target: quizStats.quizId,
        set: this.buildUpsertSet(data),
      });
  }

  async batchUpsertQuizStats(entries: QuizStatsUpsertPayload[]): Promise<void> {
    if (entries.length === 0) {
      return;
    }

    for (let i = 0; i < entries.length; i += UPSERT_CHUNK_SIZE) {
      const chunk = entries.slice(i, i + UPSERT_CHUNK_SIZE);
      await Promise.all(chunk.map(({ quizId, data }) => this.upsertQuizStats(quizId, data)));
    }
  }

  async deleteQuizStats(quizId: string): Promise<void> {
    await this.db.delete(quizStats).where(eq(quizStats.quizId, quizId));
  }

  async getQuizIdsByCategory(categoryId: string): Promise<string[]> {
    const rows = await this.db
      .select({ quizId: quizzes.quizId })
      .from(quizzes)
      .where(and(eq(quizzes.categoryId, categoryId), notDeleted(quizzes.deletedAt)));
    return rows.map((r) => r.quizId);
  }

  async getAllActiveQuizIds(): Promise<string[]> {
    const rows = await this.db
      .select({ quizId: quizzes.quizId })
      .from(quizzes)
      .where(notDeleted(quizzes.deletedAt))
      .orderBy(quizzes.quizId);
    return rows.map((row) => row.quizId);
  }

  async getAllQuizStats(): Promise<QuizStatsRow[]> {
    return this.db.select().from(quizStats);
  }

  async getMaxPopularityMetrics(): Promise<{
    maxAttempts: number;
    maxBookmarks: number;
    maxRatings: number;
  }> {
    const [row] = await this.db
      .select({
        maxAttempts: sql<number>`COALESCE(MAX(${quizStats.totalAttempts}), 0)::int`,
        maxBookmarks: sql<number>`COALESCE(MAX(${quizStats.bookmarkCount}), 0)::int`,
        maxRatings: sql<number>`COALESCE(MAX(${quizStats.ratingCount}), 0)::int`,
      })
      .from(quizStats)
      .where(
        sql`${quizStats.totalAttempts} > 0 OR ${quizStats.bookmarkCount} > 0 OR ${quizStats.ratingCount} > 0`,
      );

    return {
      maxAttempts: Number(row?.maxAttempts ?? 0),
      maxBookmarks: Number(row?.maxBookmarks ?? 0),
      maxRatings: Number(row?.maxRatings ?? 0),
    };
  }

  async getPopularityInputs(): Promise<
    Array<{
      quizId: string;
      totalAttempts: number;
      bookmarkCount: number;
      ratingCount: number;
    }>
  > {
    return this.db
      .select({
        quizId: quizStats.quizId,
        totalAttempts: quizStats.totalAttempts,
        bookmarkCount: quizStats.bookmarkCount,
        ratingCount: quizStats.ratingCount,
      })
      .from(quizStats);
  }

  // ─── AGGREGATIONS ───────────────────────────────────────────────────────────

  async aggregateAttemptsByQuiz(quizId: string): Promise<AttemptAggregation> {
    const versionIds = await this.db
      .select({ quizVersionId: quizVersions.quizVersionId })
      .from(quizVersions)
      .where(eq(quizVersions.quizId, quizId));

    const versionIdList = versionIds.map((v: { quizVersionId: string }) => v.quizVersionId);
    if (versionIdList.length === 0) {
      return {
        totalAttempts: 0,
        completedAttempts: 0,
        uniquePlayers: 0,
        averageScore: 0,
        lastAttemptAt: null,
      };
    }

    const [stats] = await this.db
      .select({
        totalAttempts: count(),
        completedAttempts: sql<number>`SUM(CASE WHEN ${quizAttempts.status} = 'completed' THEN 1 ELSE 0 END)`,
        uniquePlayers: sql<number>`COUNT(DISTINCT ${quizAttempts.userId})`,
        averageScore: sql<number>`AVG(CASE WHEN ${quizAttempts.status} = 'completed' THEN ${quizAttempts.scorePercent}::numeric ELSE NULL END)`,
        lastAttemptAt: sql<
          string | null
        >`MAX(COALESCE(${quizAttempts.finishedAt}, ${quizAttempts.startedAt}))::text`,
      })
      .from(quizAttempts)
      .where(inArray(quizAttempts.quizVersionId, versionIdList));

    return {
      totalAttempts: Number(stats?.totalAttempts ?? 0),
      completedAttempts: Number(stats?.completedAttempts ?? 0),
      uniquePlayers: Number(stats?.uniquePlayers ?? 0),
      averageScore: Number(stats?.averageScore ?? 0),
      lastAttemptAt: stats?.lastAttemptAt ?? null,
    };
  }

  async aggregateReviewsByQuiz(quizId: string): Promise<ReviewAggregation> {
    const [stats] = await this.db
      .select({
        averageRating: sql<number>`AVG(${quizReviews.rating}::numeric)`,
        ratingCount: count(),
      })
      .from(quizReviews)
      .where(and(eq(quizReviews.quizId, quizId), notDeleted(quizReviews.deletedAt)));

    return {
      averageRating: Number(stats?.averageRating ?? 0),
      ratingCount: Number(stats?.ratingCount ?? 0),
    };
  }

  async aggregateBookmarksByQuiz(quizId: string): Promise<number> {
    const [result] = await this.db
      .select({ count: sql<number>`COUNT(DISTINCT ${bookmarkCollections.userId})::int` })
      .from(bookmarkedQuizzes)
      .innerJoin(
        bookmarkCollections,
        eq(bookmarkedQuizzes.collectionId, bookmarkCollections.collectionId),
      )
      .where(eq(bookmarkedQuizzes.quizId, quizId));

    return Number(result?.count ?? 0);
  }

  // ─── TRENDING & POPULAR ─────────────────────────────────────────────────────

  async getTrendingQuizzes(limit: number, categoryId?: string): Promise<TrendingQuiz[]> {
    const results = await this.db
      .select({
        quizId: quizStats.quizId,
        creatorId: quizzes.creatorId,
        title: quizzes.title,
        slug: quizzes.slug,
        imageUrl: quizzes.imageUrl,
        trendingScore: quizStats.trendingScore,
        totalAttempts: quizStats.totalAttempts,
      })
      .from(quizStats)
      .innerJoin(quizzes, eq(quizStats.quizId, quizzes.quizId))
      .where(
        and(
          notDeleted(quizzes.deletedAt),
          eq(quizzes.isHidden, false),
          isNotNull(quizzes.publishedVersionId),
          categoryId ? eq(quizzes.categoryId, categoryId) : undefined,
        ),
      )
      .orderBy(desc(quizStats.trendingScore))
      .limit(limit);

    // Single GROUP BY for `recentAttempts` instead of N sequential
    // round-trips: one query for the candidate set, one query for the
    // last-7d attempt counts joined by `quiz_id`.
    const recentAttemptsByQuizId = await this.getRecentAttemptsByQuizIds(
      results.map((r) => r.quizId),
      168,
    );

    return results.map((row, i) => ({
      rank: i + 1,
      quizId: row.quizId,
      creatorId: row.creatorId,
      title: row.title,
      slug: row.slug,
      imageUrl: row.imageUrl,
      trendingScore: Number(row.trendingScore),
      totalAttempts: Number(row.totalAttempts),
      recentAttempts: recentAttemptsByQuizId.get(row.quizId) ?? 0,
    }));
  }

  async getPopularQuizzes(limit: number, categoryId?: string): Promise<PopularQuiz[]> {
    const results = await this.db
      .select({
        quizId: quizStats.quizId,
        creatorId: quizzes.creatorId,
        title: quizzes.title,
        slug: quizzes.slug,
        imageUrl: quizzes.imageUrl,
        popularityScore: quizStats.popularityScore,
        totalAttempts: quizStats.totalAttempts,
        avgRating: quizStats.avgRating,
        bookmarkCount: quizStats.bookmarkCount,
      })
      .from(quizStats)
      .innerJoin(quizzes, eq(quizStats.quizId, quizzes.quizId))
      .where(
        and(
          notDeleted(quizzes.deletedAt),
          eq(quizzes.isHidden, false),
          isNotNull(quizzes.publishedVersionId),
          categoryId ? eq(quizzes.categoryId, categoryId) : undefined,
        ),
      )
      .orderBy(desc(quizStats.popularityScore))
      .limit(limit);

    return results.map((row, i) => ({
      rank: i + 1,
      quizId: row.quizId,
      creatorId: row.creatorId,
      title: row.title,
      slug: row.slug,
      imageUrl: row.imageUrl,
      popularityScore: Number(row.popularityScore),
      totalAttempts: Number(row.totalAttempts),
      averageRating: Number(row.avgRating),
      bookmarkCount: Number(row.bookmarkCount),
    }));
  }

  // ─── ANALYTICS ──────────────────────────────────────────────────────────────

  async getCategoryAnalytics(categoryId: string): Promise<CategoryAnalytics | null> {
    const [category] = await this.db
      .select({ categoryId: categories.categoryId, name: categories.name })
      .from(categories)
      .where(and(eq(categories.categoryId, categoryId), notDeleted(categories.deletedAt)))
      .limit(1);

    if (!category) return null;

    const categoryQuizIds = await this.db
      .select({ quizId: quizzes.quizId })
      .from(quizzes)
      .where(
        and(
          eq(quizzes.categoryId, categoryId),
          eq(quizzes.isHidden, false),
          notDeleted(quizzes.deletedAt),
        ),
      );

    const quizIdList = categoryQuizIds.map((c) => c.quizId);

    if (quizIdList.length === 0) {
      return {
        categoryId,
        categoryName: category.name,
        summary: {
          totalQuizzes: 0,
          activeQuizzes: 0,
          totalAttempts: 0,
          uniquePlayers: 0,
          averageScore: 0,
          averageRating: 0,
        },
        topQuizzes: [],
        lastUpdated: new Date().toISOString(),
      };
    }

    const stats = await this.db
      .select()
      .from(quizStats)
      .where(inArray(quizStats.quizId, quizIdList));

    return {
      categoryId,
      categoryName: category.name,
      summary: summarizeQuizStats(stats, quizIdList.length),
      topQuizzes: await this.getPopularQuizzes(5, categoryId),
      lastUpdated: new Date().toISOString(),
    };
  }

  async getCreatorAnalytics(userId: string): Promise<CreatorAnalytics> {
    const [row] = await this.db
      .select({
        totalQuizzes: sql<number>`count(*)`,
        draftQuizzes: sql<number>`count(*) filter (where ${quizzes.publishedVersionId} is null)`,
        publishedQuizzes: sql<number>`count(*) filter (where ${quizzes.publishedVersionId} is not null)`,
        totalAttempts: sql<number>`coalesce(sum(${quizStats.totalAttempts}), 0)`,
        totalPlayers: sql<number>`coalesce(sum(${quizStats.totalPlayers}), 0)`,
        totalScoreWeighted: sql<number>`coalesce(sum(${quizStats.avgScorePercent}::numeric * ${quizStats.totalAttempts}), 0)`,
        totalAttemptsWeight: sql<number>`coalesce(sum(${quizStats.totalAttempts}), 0)`,
        totalRatingWeighted: sql<number>`coalesce(sum(${quizStats.avgRating}::numeric * ${quizStats.ratingCount}), 0)`,
        totalRatingCount: sql<number>`coalesce(sum(${quizStats.ratingCount}), 0)`,
        totalBookmarks: sql<number>`coalesce(sum(${quizStats.bookmarkCount}), 0)`,
        lastUpdated: sql<string>`coalesce(max(${quizStats.lastCalculatedAt})::text, max(${quizStats.updatedAt})::text, now()::text)`,
      })
      .from(quizzes)
      .leftJoin(quizVersions, eq(quizzes.publishedVersionId, quizVersions.quizVersionId))
      .leftJoin(quizStats, eq(quizStats.quizId, quizzes.quizId))
      .where(and(eq(quizzes.creatorId, userId), notDeleted(quizzes.deletedAt)));

    return {
      userId,
      totalQuizzes: Number(row?.totalQuizzes ?? 0),
      draftQuizzes: Number(row?.draftQuizzes ?? 0),
      publishedQuizzes: Number(row?.publishedQuizzes ?? 0),
      totalAttempts: Number(row?.totalAttempts ?? 0),
      uniquePlayers: Number(row?.totalPlayers ?? 0),
      averageScore:
        Number(row?.totalAttemptsWeight ?? 0) > 0
          ? Number(row?.totalScoreWeighted ?? 0) / Number(row?.totalAttemptsWeight ?? 0)
          : 0,
      averageRating:
        Number(row?.totalRatingCount ?? 0) > 0
          ? Number(row?.totalRatingWeighted ?? 0) / Number(row?.totalRatingCount ?? 0)
          : 0,
      totalBookmarks: Number(row?.totalBookmarks ?? 0),
      totalReviews: Number(row?.totalRatingCount ?? 0),
      lastUpdated: row?.lastUpdated ?? new Date().toISOString(),
    };
  }

  // ─── TAG ANALYTICS ──────────────────────────────────────────────────────────

  async getTagAnalytics(tagId: string): Promise<TagAnalytics | null> {
    const [tag] = await this.db
      .select({ tagId: tags.tagId, name: tags.name })
      .from(tags)
      .where(and(eq(tags.tagId, tagId), notDeleted(tags.deletedAt)))
      .limit(1);

    if (!tag) return null;

    const tagQuizIds = await this.db
      .select({ quizId: quizTags.quizId })
      .from(quizTags)
      .innerJoin(quizzes, eq(quizTags.quizId, quizzes.quizId))
      .where(
        and(eq(quizTags.tagId, tagId), notDeleted(quizzes.deletedAt), eq(quizzes.isHidden, false)),
      );

    const quizIdList = tagQuizIds.map((t) => t.quizId);

    if (quizIdList.length === 0) {
      return {
        tagId,
        tagName: tag.name,
        summary: {
          totalQuizzes: 0,
          activeQuizzes: 0,
          totalAttempts: 0,
          uniquePlayers: 0,
          averageScore: 0,
          averageRating: 0,
        },
        topQuizzes: [],
        lastUpdated: new Date().toISOString(),
      };
    }

    const stats = await this.db
      .select()
      .from(quizStats)
      .where(inArray(quizStats.quizId, quizIdList));

    return {
      tagId,
      tagName: tag.name,
      summary: summarizeQuizStats(stats, quizIdList.length),
      topQuizzes: await this.getPopularQuizzesByTag(5, quizIdList),
      lastUpdated: new Date().toISOString(),
    };
  }

  // ─── HELPERS ────────────────────────────────────────────────────────────────

  async getPopularQuizzesByTag(
    limit: number,
    tagQuizIds: string[],
  ): Promise<TagAnalytics['topQuizzes']> {
    if (tagQuizIds.length === 0) return [];

    const results = await this.db
      .select({
        quizId: quizStats.quizId,
        title: quizzes.title,
        slug: quizzes.slug,
        imageUrl: quizzes.imageUrl,
        popularityScore: quizStats.popularityScore,
        totalAttempts: quizStats.totalAttempts,
        avgRating: quizStats.avgRating,
        bookmarkCount: quizStats.bookmarkCount,
      })
      .from(quizStats)
      .innerJoin(quizzes, eq(quizStats.quizId, quizzes.quizId))
      .where(
        and(
          inArray(quizStats.quizId, tagQuizIds),
          notDeleted(quizzes.deletedAt),
          eq(quizzes.isHidden, false),
        ),
      )
      .orderBy(desc(quizStats.popularityScore))
      .limit(limit);

    return results.map((row, i) => ({
      rank: i + 1,
      quizId: row.quizId,
      title: row.title,
      slug: row.slug,
      imageUrl: row.imageUrl,
      popularityScore: Number(row.popularityScore),
      totalAttempts: Number(row.totalAttempts),
      averageRating: Number(row.avgRating),
      bookmarkCount: Number(row.bookmarkCount),
    }));
  }

  async getRecentAttemptsByQuiz(quizId: string, hours: number): Promise<number> {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    const versionIds: Array<{ quizVersionId: string }> = await this.db
      .select({ quizVersionId: quizVersions.quizVersionId })
      .from(quizVersions)
      .where(eq(quizVersions.quizId, quizId));

    const versionIdList = versionIds.map((v) => v.quizVersionId);
    if (versionIdList.length === 0) return 0;

    const [result] = await this.db
      .select({ count: count() })
      .from(quizAttempts)
      .where(
        and(inArray(quizAttempts.quizVersionId, versionIdList), gte(quizAttempts.createdAt, since)),
      );

    return Number(result?.count ?? 0);
  }

  /**
   * Counts attempts in the last `hours` window across every quiz in
   * `quizIds` in a single round-trip:
   *
   *   SELECT v.quiz_id, COUNT(*)
   *   FROM quiz_versions v JOIN quiz_attempts a ON a.quiz_version_id = v.quiz_version_id
   *   WHERE v.quiz_id = ANY($quizIds) AND a.created_at >= NOW() - $hours
   *   GROUP BY v.quiz_id
   *
   * Replaces the previous N-sequential `getRecentAttemptsByQuiz` loop
   * that scaled O(N) round-trips on a public endpoint.
   */
  async getRecentAttemptsByQuizIds(quizIds: string[], hours: number): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (quizIds.length === 0) return out;

    const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    const rows = await this.db
      .select({
        quizId: quizVersions.quizId,
        count: sql<number>`COUNT(*)::int`,
      })
      .from(quizAttempts)
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      .where(and(inArray(quizVersions.quizId, quizIds), gte(quizAttempts.createdAt, since)))
      .groupBy(quizVersions.quizId);

    for (const row of rows) {
      out.set(row.quizId, Number(row.count ?? 0));
    }
    return out;
  }
}
