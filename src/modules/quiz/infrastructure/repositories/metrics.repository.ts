import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  quizAttempts,
  quizVersions,
  quizReviews,
  bookmarkedQuizzes,
  bookmarkCollections,
} from '@/core/database/schema';
import { count, eq, and, sql, gte } from 'drizzle-orm';
import { notDeleted } from '@/common/database/soft-delete.helper';
import type { MetricsRepositoryPort } from '../../domain/analytics/ports/metrics-repository.port';

@Injectable()
export class MetricsRepository implements MetricsRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @InjectPinoLogger(MetricsRepository.name)
    private readonly logger: PinoLogger,
  ) {}

  async calculateTotalAttempts(quizId: string): Promise<number> {
    const result = await this.db
      .select({ count: count() })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      .where(and(eq(quizVersions.quizId, quizId), eq(quizAttempts.status, 'completed')));

    return Number(result[0]?.count ?? 0);
  }

  async calculateUniquePlayers(quizId: string): Promise<number> {
    const result = await this.db
      .select({ count: count(sql`DISTINCT ${quizAttempts.userId}`) })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      .where(and(eq(quizVersions.quizId, quizId), eq(quizAttempts.status, 'completed')));

    return Number(result[0]?.count ?? 0);
  }

  async calculateAverageScore(quizId: string): Promise<number> {
    const withScore = await this.db
      .select({
        avg: sql<number>`COALESCE(AVG(${quizAttempts.scorePercent}::numeric), 0)`,
      })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      .where(and(eq(quizVersions.quizId, quizId), eq(quizAttempts.status, 'completed')));

    return Number(withScore[0]?.avg ?? 0);
  }

  async calculateCompletionRate(quizId: string): Promise<number> {
    const totalResult = await this.db
      .select({ count: count() })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      .where(
        and(
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
          eq(quizVersions.quizId, quizId),
          sql`${quizAttempts.status} IN ('started', 'completed', 'abandoned')`,
        ),
      );

    const total = Number(totalResult[0]?.count ?? 0);

    if (total === 0) {
      return 0;
    }

    const completedResult = await this.db
      .select({ count: count() })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      .where(and(eq(quizVersions.quizId, quizId), eq(quizAttempts.status, 'completed')));

    const completed = Number(completedResult[0]?.count ?? 0);

    return (completed / total) * 100;
  }

  async calculateAverageRating(quizId: string): Promise<number> {
    const result = await this.db
      .select({
        avg: sql<number>`COALESCE(AVG(${quizReviews.rating}::numeric), 0)`,
      })
      .from(quizReviews)
      .where(and(eq(quizReviews.quizId, quizId), notDeleted(quizReviews.deletedAt)));

    return Number(result[0]?.avg ?? 0);
  }

  async calculateRatingCount(quizId: string): Promise<number> {
    const result = await this.db
      .select({ count: count() })
      .from(quizReviews)
      .where(and(eq(quizReviews.quizId, quizId), notDeleted(quizReviews.deletedAt)));

    return Number(result[0]?.count ?? 0);
  }

  async calculateBookmarkCount(quizId: string): Promise<number> {
    const result = await this.db
      .select({ count: sql<number>`COUNT(DISTINCT ${bookmarkCollections.userId})::int` })
      .from(bookmarkedQuizzes)
      .innerJoin(
        bookmarkCollections,
        eq(bookmarkedQuizzes.collectionId, bookmarkCollections.collectionId),
      )
      .where(eq(bookmarkedQuizzes.quizId, quizId));

    return Number(result[0]?.count ?? 0);
  }

  async calculateTrendingScore(quizId: string): Promise<number> {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const attemptWeight = 1;
    const bookmarkWeight = 2;
    const reviewWeight = 3;

    const [attemptScore, bookmarkScore, reviewScore] = await Promise.all([
      this.calculateRecentAttemptsScore(quizId, sevenDaysAgo, attemptWeight),
      this.calculateRecentBookmarksScore(quizId, sevenDaysAgo, bookmarkWeight),
      this.calculateRecentReviewsScore(quizId, sevenDaysAgo, reviewWeight),
    ]);

    return attemptScore + bookmarkScore + reviewScore;
  }

  private async calculateRecentAttemptsScore(
    quizId: string,
    since: Date,
    weight: number,
  ): Promise<number> {
    const [row] = await this.db
      .select({
        score: sql<number>`COALESCE(SUM(
          CASE
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizAttempts.createdAt})) / 3600.0 > 72 THEN 0.1
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizAttempts.createdAt})) / 3600.0 > 48 THEN 0.25
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizAttempts.createdAt})) / 3600.0 > 24 THEN 0.5
            ELSE 1.0
          END
        ) * ${weight}, 0)::float8`,
      })
      .from(quizAttempts)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access
      .innerJoin(quizVersions, eq(quizAttempts.quizVersionId, quizVersions.quizVersionId))
      .where(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
        and(eq(quizVersions.quizId, quizId), gte(quizAttempts.createdAt, since.toISOString())),
      );

    return Number(row?.score ?? 0);
  }

  private async calculateRecentBookmarksScore(
    quizId: string,
    since: Date,
    weight: number,
  ): Promise<number> {
    const [row] = await this.db
      .select({
        score: sql<number>`COALESCE(SUM(
          CASE
            WHEN EXTRACT(EPOCH FROM (NOW() - ${bookmarkedQuizzes.bookmarkedAt})) / 3600.0 > 72 THEN 0.1
            WHEN EXTRACT(EPOCH FROM (NOW() - ${bookmarkedQuizzes.bookmarkedAt})) / 3600.0 > 48 THEN 0.25
            WHEN EXTRACT(EPOCH FROM (NOW() - ${bookmarkedQuizzes.bookmarkedAt})) / 3600.0 > 24 THEN 0.5
            ELSE 1.0
          END
        ) * ${weight}, 0)::float8`,
      })
      .from(bookmarkedQuizzes)
      .where(
        and(
          eq(bookmarkedQuizzes.quizId, quizId),
          gte(bookmarkedQuizzes.bookmarkedAt, since.toISOString()),
        ),
      );

    return Number(row?.score ?? 0);
  }

  private async calculateRecentReviewsScore(
    quizId: string,
    since: Date,
    weight: number,
  ): Promise<number> {
    const [row] = await this.db
      .select({
        score: sql<number>`COALESCE(SUM(
          CASE
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizReviews.createdAt})) / 3600.0 > 72 THEN 0.1
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizReviews.createdAt})) / 3600.0 > 48 THEN 0.25
            WHEN EXTRACT(EPOCH FROM (NOW() - ${quizReviews.createdAt})) / 3600.0 > 24 THEN 0.5
            ELSE 1.0
          END
        ) * ${weight}, 0)::float8`,
      })
      .from(quizReviews)
      .where(
        and(
          eq(quizReviews.quizId, quizId),
          notDeleted(quizReviews.deletedAt),
          gte(quizReviews.createdAt, since.toISOString()),
        ),
      );

    return Number(row?.score ?? 0);
  }

  async calculatePopularityScore(
    quizId: string,
    maxAttempts: number,
    maxBookmarks: number,
    maxRatings: number,
  ): Promise<number> {
    const attemptsWeight = 0.5;
    const bookmarksWeight = 0.3;
    const ratingsWeight = 0.2;

    const totalAttempts = await this.calculateTotalAttempts(quizId);
    const bookmarkCount = await this.calculateBookmarkCount(quizId);
    const ratingCount = await this.calculateRatingCount(quizId);

    const normalizedAttempts = maxAttempts > 0 ? totalAttempts / maxAttempts : 0;
    const normalizedBookmarks = maxBookmarks > 0 ? bookmarkCount / maxBookmarks : 0;
    const normalizedRatings = maxRatings > 0 ? ratingCount / maxRatings : 0;

    const score =
      attemptsWeight * Math.min(normalizedAttempts, 1) +
      bookmarksWeight * Math.min(normalizedBookmarks, 1) +
      ratingsWeight * Math.min(normalizedRatings, 1);

    return score * 10000;
  }
}
