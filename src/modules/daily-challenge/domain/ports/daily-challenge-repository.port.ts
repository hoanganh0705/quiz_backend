import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { PgQueryResultHKT, PgTransaction } from 'drizzle-orm/pg-core';
import type * as schema from '@/core/database/schema';
import type {
  DailyChallengeAttemptRow,
  DailyChallengeHistoryCursor,
  DailyChallengeHistoryItem,
  DailyChallengeRow,
  StreakFreezeBalanceRow,
} from '../types/daily-challenge.types';
import type { StreakFreezeMilestone } from '../daily-challenge-streak.util';

export type {
  DailyChallengeAttemptRow,
  DailyChallengeHistoryCursor,
  DailyChallengeHistoryItem,
  DailyChallengeRow,
  StreakFreezeBalanceRow,
};

export type DailyChallengeTx = PgTransaction<
  PgQueryResultHKT,
  typeof schema,
  ExtractTablesWithRelations<typeof schema>
>;

export const DAILY_CHALLENGE_REPOSITORY_PORT = Symbol('DAILY_CHALLENGE_REPOSITORY_PORT');

export interface DailyChallengeRepositoryPort {
  findByDate(date: string): Promise<DailyChallengeRow | null>;
  findMostRecentExpired(nowIso: string): Promise<DailyChallengeRow | null>;
  findAttempt(challengeId: string, userId: string): Promise<DailyChallengeAttemptRow | null>;
  listUserHistory(params: {
    userId: string;
    cursor?: DailyChallengeHistoryCursor | null;
    limit: number;
  }): Promise<{
    items: DailyChallengeHistoryItem[];
    hasNextPage: boolean;
  }>;
  insertDailyChallenge(params: {
    challengeDate: string;
    quizId: string;
    quizVersionId: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questionCount: number;
    rewardXp: number;
    expiresAt: string;
    createdAt: string;
  }): Promise<{ challengeId: string }>;
  getCompletedChallengeDatesDesc(userId: string, maxDate: string): Promise<string[]>;
  getStreakFreezeBalance?(userId: string): Promise<StreakFreezeBalanceRow>;
  getFrozenChallengeDatesDesc?(userId: string, maxDate: string): Promise<string[]>;
  consumeStreakFreezeForDate?(params: {
    userId: string;
    frozenDate: string;
    nowIso: string;
  }): Promise<{ applied: boolean; freezeCount: number; lastMilestoneAwarded: number }>;
  awardStreakFreezeMilestone?(params: {
    userId: string;
    milestone: StreakFreezeMilestone;
    maxFreezes: number;
    nowIso: string;
  }): Promise<{ awarded: boolean; freezeCount: number; lastMilestoneAwarded: number }>;
  resetStreakFreezeMilestone?(userId: string, nowIso: string): Promise<void>;
  pickFeaturedQuizForRotation(): Promise<{
    quizId: string;
    quizVersionId: string;
    difficulty: 'easy' | 'medium' | 'hard';
    questionCount: number;
    rewardXp: number;
  } | null>;
  runInTransaction<T>(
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
  ): Promise<T>;
}
