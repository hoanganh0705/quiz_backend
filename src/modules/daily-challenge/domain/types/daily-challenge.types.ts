export type DailyChallengeStatus = 'pending' | 'completed' | 'expired';

export type DailyChallengeDifficulty = 'easy' | 'medium' | 'hard';

export const SKIPPED_ANSWER_SENTINEL = '__skipped__';

export type DailyChallengeRow = {
  challengeId: string;
  challengeDate: string;
  quizId: string;
  quizVersionId: string;
  rewardXp: number;
  createdAt: string;
  expiresAt: string;
  totalQuestions?: number;
  quizTitle?: string;
  quizSlug?: string;
  difficulty?: DailyChallengeDifficulty;
  categoryName?: string | null;
  scorePercent?: string | null;
  completedAt?: string | null;
  rank?: number | null;
};

export type DailyChallengeAttemptRow = {
  attemptId: string;
  challengeId: string;
  userId: string;
  answers: string[];
  nextQuestionIndex: number;
  totalQuestions: number | null;
  scorePercent: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DailyChallengeHistoryCursor = {
  challengeDate: string;
  challengeId: string;
};

export type DailyChallengeHistoryItem = {
  challengeId: string;
  challengeDate: string;
  quizId: string;
  quizTitle: string | null;
  quizSlug: string | null;
  difficulty: DailyChallengeDifficulty | null;
  scorePercent: string | null;
  completedAt: string | null;
};

export type StreakFreezeBalanceRow = {
  freezeCount: number;
  lastMilestoneAwarded: number;
};

export type DailyChallengeStreakFreezeSnapshot = {
  count: number;
  maxCount: number;
  milestones: readonly [3, 7, 14];
  nextMilestone: 3 | 7 | 14 | null;
  justEarnedMilestone: 3 | 7 | 14 | null;
  freezeAppliedForDate: string | null;
  frozenDates: string[];
};
