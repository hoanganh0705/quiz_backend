import { eq, isNull, sql } from 'drizzle-orm';
import {
  logger,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import {
  bookmarkCollections,
  bookmarkedQuizzes,
  quizAttempts,
  quizReviews,
  quizStats,
  quizVersions,
  quizzes,
} from '@/core/database/schema';

/**
 * Reconciles `quiz_stats` from actual seeded `quiz_attempts`, `quiz_reviews`,
 * and `bookmarked_quizzes` rows so denormalised metrics match ground truth.
 */
export const createQuizStatsReconcileDomain = (): SeedDomain => ({
  domain: 'quiz_stats',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const activeQuizzes = await tx
      .select({ quizId: quizzes.quizId })
      .from(quizzes)
      .where(isNull(quizzes.deletedAt));

    let inserted = 0;
    let updated = 0;

    for (const { quizId } of activeQuizzes) {
      const [attemptAgg] = await tx
        .select({
          totalAttempts: sql<number>`COUNT(${quizAttempts.attemptId})::int`,
          completedAttempts: sql<number>`COUNT(*) FILTER (WHERE ${quizAttempts.status} = 'completed')::int`,
          totalPlayers: sql<number>`COUNT(DISTINCT ${quizAttempts.userId})::int`,
          avgScore: sql<string>`COALESCE(ROUND(AVG(${quizAttempts.scorePercent}) FILTER (WHERE ${quizAttempts.status} = 'completed'), 2), 0)::text`,
          lastAttemptAt: sql<string | null>`MAX(${quizAttempts.startedAt})`,
        })
        .from(quizAttempts)
        .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
        .where(eq(quizVersions.quizId, quizId));

      const [reviewAgg] = await tx
        .select({
          ratingCount: sql<number>`COUNT(${quizReviews.reviewId})::int`,
          avgRating: sql<string>`COALESCE(ROUND(AVG(${quizReviews.rating})::numeric, 2), 0)::text`,
        })
        .from(quizReviews)
        .where(sql`${quizReviews.quizId} = ${quizId} AND ${quizReviews.deletedAt} IS NULL`);

      const [bookmarkAgg] = await tx
        .select({
          bookmarkCount: sql<number>`COUNT(DISTINCT ${bookmarkCollections.userId})::int`,
        })
        .from(bookmarkedQuizzes)
        .innerJoin(
          bookmarkCollections,
          eq(bookmarkedQuizzes.collectionId, bookmarkCollections.collectionId),
        )
        .where(eq(bookmarkedQuizzes.quizId, quizId));

      const totalAttempts = attemptAgg?.totalAttempts ?? 0;
      const completedAttempts = attemptAgg?.completedAttempts ?? 0;
      const totalPlayers = attemptAgg?.totalPlayers ?? 0;
      const avgScorePercent = attemptAgg?.avgScore ?? '0.00';
      const ratingCount = reviewAgg?.ratingCount ?? 0;
      const avgRating = reviewAgg?.avgRating ?? '0.00';
      const bookmarkCount = bookmarkAgg?.bookmarkCount ?? 0;
      const completionRate =
        totalAttempts > 0 ? ((completedAttempts / totalAttempts) * 100).toFixed(2) : '0.00';
      const popularityScore = (totalAttempts * 10 + bookmarkCount * 5 + ratingCount * 8).toFixed(4);
      const trendingScore = (completedAttempts * 12 + bookmarkCount * 6).toFixed(4);

      const [touched] = await tx
        .insert(quizStats)
        .values({
          quizId,
          totalAttempts,
          totalPlayers,
          avgScorePercent,
          avgRating,
          ratingCount,
          bookmarkCount,
          completionRate,
          popularityScore,
          trendingScore,
          lastAttemptAt: attemptAgg?.lastAttemptAt ?? null,
          lastCalculatedAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })
        .onConflictDoUpdate({
          target: quizStats.quizId,
          set: {
            totalAttempts,
            totalPlayers,
            avgScorePercent,
            avgRating,
            ratingCount,
            bookmarkCount,
            completionRate,
            popularityScore,
            trendingScore,
            lastAttemptAt: attemptAgg?.lastAttemptAt ?? null,
            lastCalculatedAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          },
        })
        .returning({ inserted: sql<boolean>`xmax = 0` });

      if (touched?.inserted) {
        inserted += 1;
      } else {
        updated += 1;
      }
    }

    logger.info(`Reconciled quiz_stats for ${activeQuizzes.length} quizzes`);
    return [{ domain: 'quiz_stats', inserted, updated, skipped: 0 }];
  },
});
