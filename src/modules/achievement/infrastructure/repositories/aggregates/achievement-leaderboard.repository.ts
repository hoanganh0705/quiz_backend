import { Inject, Injectable } from '@nestjs/common';

import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { badges, quizAttempts, userBadges, userRanking, users } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';
import { activeCurrentStreakSql } from '@/common/database/streak.helper';

import { computeRarityString } from '../../../domain/constants/achievement.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type { FeaturedBadgeRow, PublicAchievementProfileRow } from '../achievement.repository';

const NULL_RANK_SENTINEL = 2147483647;
const RARE_TIERS = new Set(['rare', 'epic', 'legendary']);

@Injectable()
export class AchievementLeaderboardRepository {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: DrizzleDB,
  ) {}

  async getPublicAchievementProfile(userId: string): Promise<PublicAchievementProfileRow | null> {
    const [aggregateRows, userBadgeRows] = await Promise.all([
      this.db
        .select({
          totalBadges: sql<number>`COUNT(DISTINCT ${userBadges.userBadgeId})::int`,
          highestRank: sql<number | null>`MIN(
            LEAST(
              COALESCE(${userRanking.allTimeRank}, ${NULL_RANK_SENTINEL}),
              COALESCE(${userRanking.weeklyRank}, ${NULL_RANK_SENTINEL}),
              COALESCE(${userRanking.monthlyRank}, ${NULL_RANK_SENTINEL})
            )
          )`,
        })
        .from(users)
        .leftJoin(
          userBadges,
          and(eq(userBadges.userId, users.userId), isNull(userBadges.revokedAt)),
        )
        .leftJoin(userRanking, eq(userRanking.userId, users.userId))
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .groupBy(users.userId)
        .limit(1),

      this.db
        .select({
          badgeId: badges.badgeId,
          badgeName: badges.name,
          earnedAt: userBadges.earnedAt,
        })
        .from(userBadges)
        .innerJoin(badges, eq(userBadges.badgeId, badges.badgeId))
        .where(and(eq(userBadges.userId, userId), isNull(userBadges.revokedAt))),
    ]);

    if (aggregateRows.length === 0) {
      return null;
    }

    const badgeIds = userBadgeRows.map((row) => row.badgeId);
    const earnerCountMap = new Map<string, number>();

    if (badgeIds.length > 0) {
      const globalCounts = await this.db
        .select({
          badgeId: userBadges.badgeId,
          earnedCount: sql<number>`COUNT(*)::int`,
        })
        .from(userBadges)
        .where(and(inArray(userBadges.badgeId, badgeIds), isNull(userBadges.revokedAt)))
        .groupBy(userBadges.badgeId);

      for (const row of globalCounts) {
        earnerCountMap.set(row.badgeId, row.earnedCount);
      }
    }

    const enriched = userBadgeRows.map((row) => {
      const earnedCount = earnerCountMap.get(row.badgeId) ?? 0;
      return {
        badgeId: row.badgeId,
        badgeName: row.badgeName,
        earnedAt: row.earnedAt,
        earnedCount,
        rarity: computeRarityString(earnedCount),
      };
    });

    const rareBadges = enriched.filter((badge) => RARE_TIERS.has(badge.rarity)).length;

    const featuredBadges: FeaturedBadgeRow[] = enriched
      .sort((a, b) => {
        if (a.earnedCount !== b.earnedCount) {
          return a.earnedCount - b.earnedCount;
        }
        return b.earnedAt.localeCompare(a.earnedAt);
      })
      .slice(0, 5)
      .map((badge) => ({
        badgeId: badge.badgeId,
        badgeName: badge.badgeName,
        rarity: badge.rarity,
      }));

    const aggregate = aggregateRows[0];

    return {
      userId,
      totalBadges: aggregate?.totalBadges ?? 0,
      rareBadges,
      highestRank:
        aggregate?.highestRank !== null &&
        aggregate?.highestRank !== undefined &&
        aggregate.highestRank < NULL_RANK_SENTINEL
          ? aggregate.highestRank
          : null,
      featuredBadges,
    };
  }

  async getUsersEligibleForStreakBadge(
    minStreakDays: number,
    excludeBadgeId: string,
    limit = 1000,
    offset = 0,
  ): Promise<{ userId: string; currentStreak: number }[]> {
    const activeStreak = activeCurrentStreakSql(users.currentStreak, users.lastStreakDay);

    const results = await this.db
      .select({
        userId: users.userId,
        currentStreak: activeStreak,
      })
      .from(users)
      .leftJoin(
        userBadges,
        and(
          eq(userBadges.userId, users.userId),
          eq(userBadges.badgeId, excludeBadgeId),
          isNull(userBadges.revokedAt),
        ),
      )
      .where(
        and(
          isNull(userBadges.userBadgeId),
          sql`${activeStreak} >= ${minStreakDays}`,
          sql`${activeStreak} > 0`,
          notDeleted(users.deletedAt),
        ),
      )
      .orderBy(asc(users.userId))
      .limit(limit)
      .offset(offset)
      .execute();

    return results
      .filter((row) => row.currentStreak !== null)
      .map((row) => ({
        userId: row.userId,
        currentStreak: row.currentStreak ?? 0,
      }));
  }

  async getUsersEligibleForRankBadge(
    maxRank: number,
    period: string,
    excludeBadgeId: string,
    limit = 1000,
    offset = 0,
  ): Promise<{ userId: string; currentRank: number }[]> {
    const rankColumn =
      period === 'daily'
        ? userRanking.dailyRank
        : period === 'weekly'
          ? userRanking.weeklyRank
          : period === 'monthly'
            ? userRanking.monthlyRank
            : userRanking.allTimeRank;

    const results = await this.db
      .select({
        userId: users.userId,
        currentRank: rankColumn,
      })
      .from(users)
      .innerJoin(userRanking, eq(userRanking.userId, users.userId))
      .leftJoin(
        userBadges,
        and(
          eq(userBadges.userId, users.userId),
          eq(userBadges.badgeId, excludeBadgeId),
          isNull(userBadges.revokedAt),
        ),
      )
      .where(
        and(
          isNull(userBadges.userBadgeId),
          sql`${rankColumn} IS NOT NULL`,
          lte(rankColumn, maxRank),
          notDeleted(users.deletedAt),
        ),
      )
      .orderBy(asc(users.userId))
      .limit(limit)
      .offset(offset)
      .execute();

    return results
      .filter((row) => row.currentRank !== null)
      .map((row) => ({
        userId: row.userId,
        currentRank: row.currentRank ?? 0,
      }));
  }

  async getUsersEligibleForXpBadge(
    minXp: number,
    excludeBadgeId: string,
    limit = 1000,
    offset = 0,
  ): Promise<{ userId: string; xpTotal: number }[]> {
    const results = await this.db
      .select({
        userId: users.userId,
        xpTotal: userRanking.allTimeXp,
      })
      .from(users)
      .innerJoin(userRanking, eq(userRanking.userId, users.userId))
      .leftJoin(
        userBadges,
        and(
          eq(userBadges.userId, users.userId),
          eq(userBadges.badgeId, excludeBadgeId),
          isNull(userBadges.revokedAt),
        ),
      )
      .where(
        and(
          isNull(userBadges.userBadgeId),
          gte(userRanking.allTimeXp, minXp),
          notDeleted(users.deletedAt),
        ),
      )
      .orderBy(asc(users.userId))
      .limit(limit)
      .offset(offset)
      .execute();

    return results.map((row) => ({
      userId: row.userId,
      xpTotal: row.xpTotal,
    }));
  }

  async getUsersEligibleForQuizCountBadge(
    minQuizzes: number,
    excludeBadgeId: string,
    limit = 1000,
    offset = 0,
  ): Promise<{ userId: string; quizCount: number }[]> {
    const completedCount = sql<number>`COUNT(${quizAttempts.attemptId})::int`;

    const results = await this.db
      .select({
        userId: users.userId,
        quizCount: completedCount,
      })
      .from(users)
      .innerJoin(
        quizAttempts,
        and(eq(quizAttempts.userId, users.userId), eq(quizAttempts.status, 'completed')),
      )
      .leftJoin(
        userBadges,
        and(
          eq(userBadges.userId, users.userId),
          eq(userBadges.badgeId, excludeBadgeId),
          isNull(userBadges.revokedAt),
        ),
      )
      .where(and(isNull(userBadges.userBadgeId), notDeleted(users.deletedAt)))
      .groupBy(users.userId)
      .having(sql`COUNT(${quizAttempts.attemptId}) >= ${minQuizzes}`)
      .orderBy(asc(users.userId))
      .limit(limit)
      .offset(offset)
      .execute();

    return results.map((row) => ({
      userId: row.userId,
      quizCount: row.quizCount,
    }));
  }

  async getUserMetricsForReevaluation(userId: string): Promise<{
    streakDays: number;
    xpTotal: number;
    quizCount: number;
    quizzesPassed: number;
    perfectScores: number;
    globalRank: number | null;
    weeklyRank: number | null;
    monthlyRank: number | null;
  }> {
    const activeStreak = activeCurrentStreakSql(users.currentStreak, users.lastStreakDay);

    const [userAndRankingRows, attemptStatsRows] = await Promise.all([
      this.db
        .select({
          streakDays: activeStreak,
          xpTotal: userRanking.allTimeXp,
          globalRank: userRanking.allTimeRank,
          weeklyRank: userRanking.weeklyRank,
          monthlyRank: userRanking.monthlyRank,
        })
        .from(users)
        .leftJoin(userRanking, eq(userRanking.userId, users.userId))
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .limit(1),
      this.db
        .select({
          quizCount: sql<number>`COUNT(*)::int`,
          quizzesPassed: sql<number>`COUNT(*) FILTER (WHERE ${quizAttempts.scorePercent} >= 60)::int`,
          perfectScores: sql<number>`COUNT(*) FILTER (WHERE ${quizAttempts.scorePercent} = 100)::int`,
        })
        .from(quizAttempts)
        .where(and(eq(quizAttempts.userId, userId), eq(quizAttempts.status, 'completed'))),
    ]);

    const ur = userAndRankingRows[0];
    const stats = attemptStatsRows[0];

    return {
      streakDays: ur?.streakDays ?? 0,
      xpTotal: ur?.xpTotal ?? 0,
      quizCount: stats?.quizCount ?? 0,
      quizzesPassed: stats?.quizzesPassed ?? 0,
      perfectScores: stats?.perfectScores ?? 0,
      globalRank: ur?.globalRank ?? null,
      weeklyRank: ur?.weeklyRank ?? null,
      monthlyRank: ur?.monthlyRank ?? null,
    };
  }
}
