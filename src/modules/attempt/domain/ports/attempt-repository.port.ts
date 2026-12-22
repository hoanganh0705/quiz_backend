import type { AttemptStatus, AttemptContextType } from '../../types/attempt.types';
import type {
  AttemptListCursorPayload,
  AttemptListSortField,
} from '../../mappers/attempt-cursor.mapper';
import type { QuizDifficulty } from '@/modules/quiz/types/quiz.types';

export type AttemptRow = {
  attemptId: string;
  userId: string;
  quizVersionId: string;
  contextType: AttemptContextType;
  contextRefId: string | null;
  status: AttemptStatus;
  scorePercent: string | null;
  correctCount: number | null;
  startedAt: string;
  finishedAt: string | null;
  timeTakenMs: number | null;
  xpEarned: number;
  createdAt: string;
  updatedAt: string;
};

export type AttemptDetailRow = AttemptRow & {
  quizId: string;
  quizTitle: string;
  quizSlug: string;
  quizCreatorId: string | null;
  versionNumber: number;
  difficulty: QuizDifficulty;
  durationMs: number;
  passingScorePercent: number;
  rewardXp: number;
};

export type AttemptListRow = {
  attemptId: string;
  userId: string;
  quizVersionId: string;
  contextType: AttemptContextType;
  contextRefId: string | null;
  status: AttemptStatus;
  scorePercent: string | null;
  correctCount: number | null;
  startedAt: string;
  finishedAt: string | null;
  timeTakenMs: number | null;
  xpEarned: number;
  createdAt: string;
  updatedAt: string;
  quizId: string;
  quizTitle: string;
  quizSlug: string;
  versionNumber: number;
  difficulty: QuizDifficulty;
  sortCompletedAt: string | null;
  sortCreatedAt: string;
  sortScore: number | null;
};

export type UserAttemptStatsRow = {
  totalAttempts: number;
  completedAttempts: number;
  abandonedAttempts: number;
  averageScore: number;
  totalTimeTakenMs: number;
  lastAttemptAt: string | null;
  favoriteCategory: { categoryId: string; name: string } | null;
};

export interface AttemptRepositoryPort {
  getAttemptById(attemptId: string): Promise<AttemptRow | null>;

  getAttemptDetailById(attemptId: string): Promise<AttemptDetailRow | null>;

  getActiveAttemptByUserAndVersion(
    userId: string,
    quizVersionId: string,
  ): Promise<AttemptRow | null>;

  listAttemptsByUser(params: {
    userId: string;
    limit: number;
    cursor?: AttemptListCursorPayload | null;
    status?: AttemptStatus;
    quizId?: string;
    categoryId?: string;
    fromDate?: string;
    toDate?: string;
    sortBy: AttemptListSortField;
  }): Promise<AttemptListRow[]>;

  hasAttemptsBefore(userId: string, beforeIso: string): Promise<boolean>;

  createAttempt(params: {
    userId: string;
    quizVersionId: string;
    contextType: AttemptContextType;
    contextRefId: string | null;
    nowIso: string;
  }): Promise<AttemptRow>;

  abandonAttempt(params: {
    attemptId: string;
    userId: string;
    nowIso: string;
  }): Promise<AttemptRow>;

  /**
   * @transactional
   * Completes an attempt and all its side effects (quiz stats, XP) in a single atomic transaction.
   * All writes commit together or rollback together.
   *
   * Returns the completed attempt row alongside `preCompletionCount` — the number of
   * completed attempts the user had BEFORE this completion — so callers can atomically
   * determine whether a quiz-milestone threshold was crossed without a separate query.
   */
  completeAttemptAndSideEffects(params: {
    attemptId: string;
    quizVersionId: string;
    startedAt: string;
    passingScorePercent: number;
    rewardXp: number;
    nowIso: string;
    quizId: string;
    userId: string;
    /**
     * When the attempt earns XP > 0, the same DB transaction also inserts an
     * `outbox_events` row for `attempt.xp_to_publish`, so the XP dispatch to
     * the ranking module is durable across Redis outages.
     */
    xpOutbox?: {
      idempotencyKey: string;
      correlationId?: string;
    };
  }): Promise<{
    completed: AttemptRow;
    preCompletionCount: number;
    totalQuestions: number;
    correctCount: number;
    scorePercent: string;
    timeTakenMs: number;
    xpEarned: number;
  }>;

  /**
   * Returns aggregated attempt statistics for a user.
   * Includes status counts, average score, total time, and favorite category.
   * All aggregation logic lives in the repository query.
   */
  getUserAttemptStats(
    userId: string,
    options?: { readonly fromDate?: string },
  ): Promise<UserAttemptStatsRow>;
}

export const ATTEMPT_REPOSITORY_PORT = Symbol('ATTEMPT_REPOSITORY_PORT');
