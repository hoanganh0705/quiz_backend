import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { notDeleted } from '@/common/database/soft-delete.helper';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  dailyChallenge,
  dailyChallengeAttempt,
  dailyChallengeFreezeDays,
  quizzes,
  quizVersions,
  categories,
  userStreakFreezeBalances,
} from '@/core/database/schema';
import type { StreakFreezeMilestone } from '../../domain/daily-challenge-streak.util';
import type {
  DailyChallengeAttemptRow,
  DailyChallengeHistoryCursor,
  DailyChallengeHistoryItem,
  DailyChallengeRepositoryPort,
  DailyChallengeRow,
  DailyChallengeTx,
  StreakFreezeBalanceRow,
} from '../../domain/ports/daily-challenge-repository.port';

export type { DailyChallengeTx };

const DAILY_CHALLENGE_BASE_PROJECTION = {
  challengeId: dailyChallenge.challengeId,
  challengeDate: dailyChallenge.challengeDate,
  quizId: dailyChallenge.quizId,
  quizVersionId: dailyChallenge.quizVersionId,
  rewardXp: dailyChallenge.rewardXp,
  createdAt: dailyChallenge.createdAt,
  expiresAt: dailyChallenge.expiresAt,
  quizTitle: quizzes.title,
  quizSlug: quizzes.slug,
  difficulty: quizVersions.difficulty,
  totalQuestions: dailyChallenge.totalQuestions,
  categoryName: categories.name,
};

@Injectable()
export class DailyChallengeRepository implements DailyChallengeRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findByDate(date: string): Promise<DailyChallengeRow | null> {
    const [row] = await this.db
      .select(DAILY_CHALLENGE_BASE_PROJECTION)
      .from(dailyChallenge)
      .innerJoin(quizzes, eq(dailyChallenge.quizId, quizzes.quizId))
      .innerJoin(quizVersions, eq(dailyChallenge.quizVersionId, quizVersions.quizVersionId))
      .leftJoin(categories, eq(quizzes.categoryId, categories.categoryId))
      .where(and(eq(dailyChallenge.challengeDate, date), notDeleted(quizzes.deletedAt)))
      .limit(1);

    return row ?? null;
  }

  async findMostRecentExpired(nowIso: string): Promise<DailyChallengeRow | null> {
    const [row] = await this.db
      .select(DAILY_CHALLENGE_BASE_PROJECTION)
      .from(dailyChallenge)
      .innerJoin(quizzes, eq(dailyChallenge.quizId, quizzes.quizId))
      .innerJoin(quizVersions, eq(dailyChallenge.quizVersionId, quizVersions.quizVersionId))
      .leftJoin(categories, eq(quizzes.categoryId, categories.categoryId))
      .where(and(sql`${dailyChallenge.expiresAt} <= ${nowIso}`, notDeleted(quizzes.deletedAt)))
      .orderBy(desc(dailyChallenge.challengeDate))
      .limit(1);

    return row ?? null;
  }

  async findAttempt(challengeId: string, userId: string): Promise<DailyChallengeAttemptRow | null> {
    const [row] = await this.db
      .select()
      .from(dailyChallengeAttempt)
      .where(
        and(
          eq(dailyChallengeAttempt.challengeId, challengeId),
          eq(dailyChallengeAttempt.userId, userId),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  async listUserHistory(params: {
    userId: string;
    cursor?: DailyChallengeHistoryCursor | null;
    limit: number;
  }): Promise<{
    items: DailyChallengeHistoryItem[];
    hasNextPage: boolean;
  }> {
    const filters: SQL[] = [
      eq(dailyChallengeAttempt.userId, params.userId),
      sql`${dailyChallengeAttempt.completedAt} IS NOT NULL`,
    ];

    if (params.cursor) {
      filters.push(
        sql`(${dailyChallenge.challengeDate}, ${dailyChallenge.challengeId}) < (${params.cursor.challengeDate}, ${params.cursor.challengeId})`,
      );
    }

    const rows = await this.db
      .select({
        challengeId: dailyChallenge.challengeId,
        challengeDate: dailyChallenge.challengeDate,
        quizId: dailyChallenge.quizId,
        quizTitle: quizzes.title,
        quizSlug: quizzes.slug,
        difficulty: quizVersions.difficulty,
        scorePercent: dailyChallengeAttempt.scorePercent,
        completedAt: dailyChallengeAttempt.completedAt,
      })
      .from(dailyChallengeAttempt)
      .innerJoin(dailyChallenge, eq(dailyChallengeAttempt.challengeId, dailyChallenge.challengeId))
      .innerJoin(quizzes, eq(dailyChallenge.quizId, quizzes.quizId))
      .innerJoin(quizVersions, eq(dailyChallenge.quizVersionId, quizVersions.quizVersionId))
      .where(and(...filters))
      .orderBy(desc(dailyChallenge.challengeDate), desc(dailyChallenge.challengeId))
      .limit(params.limit + 1);

    const hasNextPage = rows.length > params.limit;
    const items = (hasNextPage ? rows.slice(0, params.limit) : rows) as DailyChallengeHistoryItem[];
    return { items, hasNextPage };
  }

  async insertDailyChallenge(params: {
    challengeDate: string;
    quizId: string;
    quizVersionId: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questionCount: number;
    rewardXp: number;
    expiresAt: string;
    createdAt: string;
  }): Promise<{ challengeId: string }> {
    const [row] = await this.db
      .insert(dailyChallenge)
      .values({
        challengeDate: params.challengeDate,
        quizId: params.quizId,
        quizVersionId: params.quizVersionId,
        rewardXp: params.rewardXp,
        totalQuestions: params.questionCount,
        createdAt: params.createdAt,
        expiresAt: params.expiresAt,
      })
      .onConflictDoNothing({ target: dailyChallenge.challengeDate })
      .returning({ challengeId: dailyChallenge.challengeId });

    return { challengeId: row?.challengeId ?? '' };
  }

  async getCompletedChallengeDatesDesc(userId: string, maxDate: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({
        challengeDate: dailyChallenge.challengeDate,
      })
      .from(dailyChallengeAttempt)
      .innerJoin(dailyChallenge, eq(dailyChallengeAttempt.challengeId, dailyChallenge.challengeId))
      .where(
        and(
          eq(dailyChallengeAttempt.userId, userId),
          sql`${dailyChallengeAttempt.completedAt} IS NOT NULL`,
          sql`${dailyChallenge.challengeDate} <= ${maxDate}`,
        ),
      )
      .orderBy(desc(dailyChallenge.challengeDate))
      .limit(366);

    return rows.map((row) => row.challengeDate);
  }

  async getStreakFreezeBalance(userId: string): Promise<StreakFreezeBalanceRow> {
    const [row] = await this.db
      .select({
        freezeCount: userStreakFreezeBalances.freezeCount,
        lastMilestoneAwarded: userStreakFreezeBalances.lastMilestoneAwarded,
      })
      .from(userStreakFreezeBalances)
      .where(eq(userStreakFreezeBalances.userId, userId))
      .limit(1);

    return row ?? { freezeCount: 0, lastMilestoneAwarded: 0 };
  }

  async getFrozenChallengeDatesDesc(userId: string, maxDate: string): Promise<string[]> {
    const rows = await this.db
      .select({ frozenDate: dailyChallengeFreezeDays.frozenDate })
      .from(dailyChallengeFreezeDays)
      .where(
        and(
          eq(dailyChallengeFreezeDays.userId, userId),
          sql`${dailyChallengeFreezeDays.frozenDate} <= ${maxDate}`,
        ),
      )
      .orderBy(desc(dailyChallengeFreezeDays.frozenDate))
      .limit(90);

    return rows.map((row) => row.frozenDate);
  }

  async consumeStreakFreezeForDate(params: {
    userId: string;
    frozenDate: string;
    nowIso: string;
  }): Promise<{ applied: boolean; freezeCount: number; lastMilestoneAwarded: number }> {
    return this.db.transaction(async (tx) => {
      const [balance] = await tx
        .select({
          freezeCount: userStreakFreezeBalances.freezeCount,
          lastMilestoneAwarded: userStreakFreezeBalances.lastMilestoneAwarded,
        })
        .from(userStreakFreezeBalances)
        .where(eq(userStreakFreezeBalances.userId, params.userId))
        .for('update')
        .limit(1);

      if (!balance || balance.freezeCount < 1) {
        return {
          applied: false,
          freezeCount: balance?.freezeCount ?? 0,
          lastMilestoneAwarded: balance?.lastMilestoneAwarded ?? 0,
        };
      }

      const inserted = await tx
        .insert(dailyChallengeFreezeDays)
        .values({
          userId: params.userId,
          frozenDate: params.frozenDate,
          consumedAt: params.nowIso,
        })
        .onConflictDoNothing({
          target: [dailyChallengeFreezeDays.userId, dailyChallengeFreezeDays.frozenDate],
        })
        .returning({ freezeDayId: dailyChallengeFreezeDays.freezeDayId });

      if (inserted.length === 0) {
        return {
          applied: false,
          freezeCount: balance.freezeCount,
          lastMilestoneAwarded: balance.lastMilestoneAwarded,
        };
      }

      const nextCount = balance.freezeCount - 1;
      await tx
        .update(userStreakFreezeBalances)
        .set({
          freezeCount: nextCount,
          updatedAt: params.nowIso,
        })
        .where(eq(userStreakFreezeBalances.userId, params.userId));

      return {
        applied: true,
        freezeCount: nextCount,
        lastMilestoneAwarded: balance.lastMilestoneAwarded,
      };
    });
  }

  async awardStreakFreezeMilestone(params: {
    userId: string;
    milestone: StreakFreezeMilestone;
    maxFreezes: number;
    nowIso: string;
  }): Promise<{ awarded: boolean; freezeCount: number; lastMilestoneAwarded: number }> {
    return this.db.transaction(async (tx) => {
      await tx
        .insert(userStreakFreezeBalances)
        .values({
          userId: params.userId,
          freezeCount: 0,
          lastMilestoneAwarded: 0,
          updatedAt: params.nowIso,
        })
        .onConflictDoNothing({ target: userStreakFreezeBalances.userId });

      const [balance] = await tx
        .select({
          freezeCount: userStreakFreezeBalances.freezeCount,
          lastMilestoneAwarded: userStreakFreezeBalances.lastMilestoneAwarded,
        })
        .from(userStreakFreezeBalances)
        .where(eq(userStreakFreezeBalances.userId, params.userId))
        .for('update')
        .limit(1);

      const currentCount = balance?.freezeCount ?? 0;
      const currentMilestone = balance?.lastMilestoneAwarded ?? 0;

      if (params.milestone <= currentMilestone) {
        return {
          awarded: false,
          freezeCount: currentCount,
          lastMilestoneAwarded: currentMilestone,
        };
      }

      const nextCount = Math.min(currentCount + 1, params.maxFreezes);
      await tx
        .update(userStreakFreezeBalances)
        .set({
          freezeCount: nextCount,
          lastMilestoneAwarded: params.milestone,
          updatedAt: params.nowIso,
        })
        .where(eq(userStreakFreezeBalances.userId, params.userId));

      return {
        awarded: true,
        freezeCount: nextCount,
        lastMilestoneAwarded: params.milestone,
      };
    });
  }

  async resetStreakFreezeMilestone(userId: string, nowIso: string): Promise<void> {
    await this.db
      .update(userStreakFreezeBalances)
      .set({
        lastMilestoneAwarded: 0,
        updatedAt: nowIso,
      })
      .where(eq(userStreakFreezeBalances.userId, userId));
  }

  async pickFeaturedQuizForRotation(): Promise<{
    quizId: string;
    quizVersionId: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questionCount: number;
    rewardXp: number;
  } | null> {
    const rows = await this.db.execute(sql<{
      quiz_id: string;
      quiz_version_id: string;
      difficulty: 'easy' | 'medium' | 'hard';
      question_count: number;
      reward_xp: number;
    }>`
      SELECT
        q.quiz_id,
        qv.quiz_version_id,
        qv.difficulty,
        (SELECT COUNT(*)::int FROM quiz_questions WHERE quiz_version_id = qv.quiz_version_id) AS question_count,
        qv.reward_xp
      FROM quizzes q
      INNER JOIN quiz_versions qv ON qv.quiz_id = q.quiz_id AND qv.status = 'published'
      LEFT JOIN (
        SELECT quiz_id, MAX(challenge_date) AS last_used_date
        FROM daily_challenge
        GROUP BY quiz_id
      ) used ON used.quiz_id = q.quiz_id
      WHERE q.is_hidden = false
        AND q.deleted_at IS NULL
      ORDER BY
        used.last_used_date ASC NULLS FIRST,
        q.is_featured DESC,
        qv.published_at DESC NULLS LAST,
        q.created_at DESC
      LIMIT 1
    `);

    type Row = {
      quiz_id: string;
      quiz_version_id: string;
      difficulty: 'easy' | 'medium' | 'hard';
      question_count: number;
      reward_xp: number;
    };
    const list = (rows as unknown as { rows?: Row[] }).rows ?? [];
    const row = list[0];
    if (!row) return null;
    return {
      quizId: row.quiz_id,
      quizVersionId: row.quiz_version_id,
      difficulty: row.difficulty,
      questionCount: row.question_count,
      rewardXp: row.reward_xp,
    };
  }

  async runInTransaction<T>(
    work: (
      tx: DailyChallengeTx,
      helpers: {
        lockAttemptForUpdate(params: {
          challengeId: string;
          userId: string;
        }): Promise<DailyChallengeAttemptRow | null>;
        upsertAttempt(params: {
          challengeId: string;
          userId: string;
          answers: string[];
          nextQuestionIndex: number;
          totalQuestions: number | null;
          scorePercent: string | null;
          completedAt: string | null;
          nowIso: string;
        }): Promise<DailyChallengeAttemptRow>;
      },
    ) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const helpers = {
        lockAttemptForUpdate: async (params: {
          challengeId: string;
          userId: string;
        }): Promise<DailyChallengeAttemptRow | null> => {
          // Serialize concurrent submissions for the same (user, challenge),
          // including when no attempt row exists yet (questionIndex === 0).
          const lockKey = `daily_challenge_attempt:${params.challengeId}:${params.userId}`;
          await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

          const [row] = await tx
            .select()
            .from(dailyChallengeAttempt)
            .where(
              and(
                eq(dailyChallengeAttempt.challengeId, params.challengeId),
                eq(dailyChallengeAttempt.userId, params.userId),
              ),
            )
            .for('update')
            .limit(1);
          return row ?? null;
        },
        upsertAttempt: async (params: {
          challengeId: string;
          userId: string;
          answers: string[];
          nextQuestionIndex: number;
          totalQuestions: number | null;
          scorePercent: string | null;
          completedAt: string | null;
          nowIso: string;
        }): Promise<DailyChallengeAttemptRow> => {
          const [row] = await tx
            .insert(dailyChallengeAttempt)
            .values({
              challengeId: params.challengeId,
              userId: params.userId,
              answers: params.answers,
              nextQuestionIndex: params.nextQuestionIndex,
              totalQuestions: params.totalQuestions,
              scorePercent: params.scorePercent,
              completedAt: params.completedAt,
              createdAt: params.nowIso,
              updatedAt: params.nowIso,
            })
            .onConflictDoUpdate({
              target: [dailyChallengeAttempt.challengeId, dailyChallengeAttempt.userId],
              set: {
                answers: params.answers,
                nextQuestionIndex: params.nextQuestionIndex,
                totalQuestions: params.totalQuestions,
                scorePercent: params.scorePercent,
                completedAt: params.completedAt,
                updatedAt: params.nowIso,
              },
            })
            .returning();
          return row;
        },
      };
      return work(tx, helpers);
    });
  }
}
