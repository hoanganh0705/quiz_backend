import type { QuizDifficulty } from '@/modules/quiz/types/quiz.types';
import type { QuizInstanceStatus } from '../../types/instance.types';

export type QuizInstanceRow = {
  instanceId: string;
  quizVersionId: string;
  hostUserId: string;
  maxPlayers: number | null;
  status: string;
  createdAt: string;
  startedAt: string | null;
  closedAt: string | null;
  updatedAt: string;
  version: number;
  countdownStartedAt: string | null;
};

export type QuizInstanceDetailRow = QuizInstanceRow & {
  versionNumber: number;
  difficulty: QuizDifficulty;
  durationMs: number;
  passingScorePercent: number;
  rewardXp: number;
  quizId: string;
  quizTitle: string;
  quizSlug: string;
  quizCreatorId: string | null;
  hostUsername: string;
  hostDisplayName: string | null;
};

export type QuizInstanceListRow = QuizInstanceDetailRow & {
  playerCount: number;
};

export type QuizInstancePlayerRow = {
  instancePlayerId: string;
  instanceId: string;
  userId: string;
  attemptId: string | null;
  status: string;
  joinedAt: string;
  leftAt: string | null;
};

export type InstanceLeaderboardEntry = {
  instancePlayerId: string;
  instanceId: string;
  userId: string;
  attemptId: string | null;
  status: string;
  joinedAt: string;
  leftAt: string | null;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isVip?: boolean;
  scorePercent: number | null;
  correctCount: number | null;
  answeredCount: number;
  timeTakenMs: number | null;
  rank: number;
};

export type InstancePlayerWithProfile = {
  instancePlayerId: string;
  instanceId: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isVip?: boolean;
  status: string;
  attemptId: string | null;
  joinedAt: string;
};

export type InstanceCursorPayload = {
  createdAt: string;
  instanceId: string;
};

export type LeaderboardCursorPayload = {
  rank: number;
  instancePlayerId: string;
};

export type AttemptContextInfo = {
  contextType: string;
  contextRefId: string | null;
  userId: string;
  quizVersionId: string;
  status: string;
};

export interface QuizInstanceRepositoryPort {
  createInstanceWithHost(params: {
    quizVersionId: string;
    hostUserId: string;
    maxPlayers: number | null;
    nowIso: string;
  }): Promise<{ instanceId: string; hostPlayerId: string }>;

  getInstanceById(instanceId: string): Promise<QuizInstanceRow | null>;

  getInstanceDetailById(instanceId: string): Promise<QuizInstanceDetailRow | null>;

  instanceExists(instanceId: string): Promise<boolean>;

  updateInstanceStatus(params: {
    instanceId: string;
    status: QuizInstanceStatus;
    nowIso: string;
    startedAt?: string;
    closedAt?: string;
    countdownStartedAt?: string | null;
    expectedVersion: number;
  }): Promise<{ version: number }>;

  getPlayer(instanceId: string, userId: string): Promise<QuizInstancePlayerRow | null>;

  listPlayers(instanceId: string): Promise<QuizInstancePlayerRow[]>;

  addPlayer(params: {
    instanceId: string;
    userId: string;
    nowIso: string;
  }): Promise<QuizInstancePlayerRow>;

  joinInstanceAtomic(params: {
    instanceId: string;
    userId: string;
    maxPlayers: number | null;
    nowIso: string;
  }): Promise<{ joined: boolean; player?: QuizInstancePlayerRow }>;

  getLeaderboard(params: {
    instanceId: string;
    limit: number;
    cursor?: LeaderboardCursorPayload | null;
  }): Promise<{ items: InstanceLeaderboardEntry[]; hasNextPage: boolean }>;

  countPlayers(instanceId: string): Promise<number>;

  linkAttemptToPlayer(params: {
    instanceId: string;
    userId: string;
    attemptId: string;
    status: 'joined' | 'ready' | 'playing' | 'disconnected' | 'finished';
  }): Promise<void>;

  updatePlayerStatus(params: {
    instanceId: string;
    userId: string;
    status: 'joined' | 'ready' | 'playing' | 'disconnected' | 'finished';
  }): Promise<void>;

  getPlayerByUserAndInstance(params: {
    instanceId: string;
    userId: string;
  }): Promise<QuizInstancePlayerRow | null>;

  listInstances(params: {
    limit: number;
    cursor?: InstanceCursorPayload | null;
    filters?: {
      status?: 'open' | 'countdown' | 'running' | 'closed' | 'finished';
      difficulty?: string;
      quizId?: string;
      creatorId?: string;
    };
  }): Promise<QuizInstanceListRow[]>;

  findDueCountdowns(params: { nowIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
      countdownStartedAt: string;
    }>
  >;

  findAbandonedInstances(params: { cutoffIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
    }>
  >;

  findExpiredRunningInstances?(params: { nowIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
    }>
  >;

  disconnectPlayersByInstance(instanceId: string): Promise<void>;

  getPlayerWithProfile(
    instanceId: string,
    userId: string,
  ): Promise<InstancePlayerWithProfile | null>;

  listPlayersWithProfile(params: {
    instanceId: string;
    limit: number;
    cursor?: { joinedAt: string; instancePlayerId: string } | null;
  }): Promise<{ items: InstancePlayerWithProfile[]; hasNextPage: boolean }>;

  countInstancesHostedByUser(userId: string): Promise<number>;

  countFinishedInstancesByUser(userId: string): Promise<number>;

  getAttemptContextInfo(attemptId: string): Promise<AttemptContextInfo | null>;
}

export const QUIZ_INSTANCE_REPOSITORY_PORT = Symbol('QUIZ_INSTANCE_REPOSITORY_PORT');
