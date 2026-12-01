import type { UserAnalytics } from '../types/user-analytics';
import type { DrizzleDB } from '@/core/database/database.module';

export interface UserMeRow {
  userId: string;
  username: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarPublicId: string | null;
  bio: string | null;
  xpTotal: number;
  currentStreak: number;
  longestStreak: number;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface UserPublicRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarPublicId: string | null;
}

export interface UserLookupRow {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  avatarPublicId: string | null;
  isVerified: boolean;
}

export type ModeratorRole = 'admin' | 'moderator';

export interface UserRankingRow {
  userId: string;
  globalRank: number | null;
  totalScore: number;
  updatedAt: string;
}

export interface StreakCacheUpdateResult {
  currentStreak: number;
  longestStreak: number;
  lastStreakDay: string | null;
}

export interface UserActivityRow {
  eventId: string;
  eventType: string;
  createdAt: string;
  metadata: unknown;
}

export interface UserRepositoryPort {
  findMeById(userId: string): Promise<UserMeRow | null>;
  findAvatarPublicIdByUserId(userId: string): Promise<string | null>;
  findUserProfileSettings(userId: string): Promise<{ isPublic: boolean } | null>;
  findUserPrivacyFlags(userId: string): Promise<{
    isPublic: boolean;
    showStatistics: boolean;
    showAchievements: boolean;
    showActivity: boolean;
    showRankImprovement: boolean;
    showTournamentActivity: boolean;
  } | null>;
  getUserRanking(userId: string): Promise<UserRankingRow | null>;
  createUserRanking(userId: string): Promise<UserRankingRow>;
  getUserAnalytics(userId: string): Promise<UserAnalytics>;
  listUserActivity(params: {
    userId: string;
    limit: number;
    cursor?: { createdAt: string; eventId: string } | null;
  }): Promise<UserActivityRow[]>;
  updateProfile(
    userId: string,
    patch: {
      displayName?: string | null;
      bio?: string | null;
      avatarPublicId?: string | null;
      avatarUrl?: string | null;
    },
    nowIso: string,
  ): Promise<UserMeRow | null>;
  updatePreferences(
    userId: string,
    settings: Record<string, unknown>,
    nowIso: string,
  ): Promise<UserMeRow | null>;

  updatePrivacy(
    userId: string,
    flags: {
      isPublic?: boolean;
      showStatistics?: boolean;
      showAchievements?: boolean;
      showActivity?: boolean;
      showRankImprovement?: boolean;
      showTournamentActivity?: boolean;
    },
    nowIso: string,
  ): Promise<UserMeRow | null>;

  updateStreakCache(
    userId: string,
    finishedAt: Date,
    tx?: DrizzleDB,
  ): Promise<StreakCacheUpdateResult | null>;

  findByUsernames(usernames: string[]): Promise<UserPublicRow[]>;
  findByUsername(username: string): Promise<UserLookupRow | null>;

  findUsersByRole(roles: ModeratorRole[]): Promise<{ userId: string }[]>;
}

export const USER_REPOSITORY_PORT = Symbol('USER_REPOSITORY_PORT');
