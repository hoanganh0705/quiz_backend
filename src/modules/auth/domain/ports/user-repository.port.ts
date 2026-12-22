import type { AuthIdentity } from '../../types/auth-context.types';
import type { RevokedSessionRef } from './session-repository.port';

export interface IssueEmailVerificationOtpParams {
  userId: string;
  otpId: string;
  otpHash: string;
  expiresAtIso: string;
  maxAttempts: number;
  nowIso: string;
}

export interface VerifyEmailWithOtpParams {
  email: string;
  nowIso: string;
  verifyHash: (ctx: { otpId: string; userId: string; storedHash: string }) => boolean;
}

export type VerifyEmailOtpOutcome =
  | { status: 'verified'; userId: string; otpId: string }
  | { status: 'invalid'; userId?: string; otpId?: string }
  | { status: 'expired'; userId: string; otpId: string }
  | { status: 'max_attempts'; userId: string; otpId: string };

export interface UserRepositoryPort {
  /**
   * Finds an active user by email for OAuth linking decisions.
   * Returns only identity fields needed for the OAuth login flow.
   */
  findActiveIdentityByEmail(email: string): Promise<{
    userId: string;
    username: string;
    email: string;
    isVerified: boolean;
    role: AuthIdentity['role'];
  } | null>;

  findActiveByEmailWithPassword(email: string): Promise<{
    userId: string;
    username: string;
    email: string;
    role: AuthIdentity['role'];
    passwordHash: string;
    isVerified: boolean;
  } | null>;

  findActiveIdentityById(userId: string): Promise<{
    userId: string;
    username: string;
    email: string;
    role: AuthIdentity['role'];
  } | null>;

  findActiveUserProfile(userId: string): Promise<{
    userId: string;
    username: string;
    email: string;
    role: AuthIdentity['role'];
    isVerified: boolean;
  } | null>;

  findActiveUserCredentialsById(userId: string): Promise<{
    userId: string;
    email: string;
    passwordHash: string;
  } | null>;

  /**
   * Atomically creates a user and records their initial password hash in
   * `password_history`. Returns `null` when a unique constraint violation
   * (duplicate email or username) occurs so registration can respond with
   * a generic anti-enumeration acknowledgement.
   */
  createUserWithPasswordHistory(params: {
    email: string;
    username: string;
    passwordHash: string;
    nowIso: string;
  }): Promise<{
    userId: string;
    username: string;
    email: string;
    role: AuthIdentity['role'];
    createdAt: string;
    isVerified: boolean;
  } | null>;

  issueEmailVerificationOtp(params: IssueEmailVerificationOtpParams): Promise<boolean>;

  verifyEmailWithOtp(params: VerifyEmailWithOtpParams): Promise<VerifyEmailOtpOutcome>;

  findActiveVerificationStatusByEmail(
    email: string,
  ): Promise<{ userId: string; email: string; isVerified: boolean } | null>;

  isUsernameAvailable(username: string): Promise<boolean>;

  getSecurityMetadata(userId: string): Promise<{
    emailVerified: boolean;
    lastPasswordChangedAt: string | null;
    lastLoginAt: string | null;
    activeSessionCount: number;
  } | null>;

  /**
   * Returns the most recent `count` password hashes for the given user,
   * ordered newest-first. Used by ChangePasswordService and PasswordResetService
   * to enforce the password reuse policy before accepting a new password.
   */
  getRecentPasswordHashes(userId: string, count: number): Promise<string[]>;

  createPasswordResetToken(userId: string, tokenHash: string, expiresAt: string): Promise<void>;

  findActivePasswordResetTokenByHash(
    tokenHash: string,
    nowIso: string,
  ): Promise<{ userId: string; passwordResetTokenId: string } | null>;

  /**
   * Atomically consumes a password-reset token, archives the new password hash
   * into `password_history`, updates the user's password hash, revokes all active
   * sessions, and schedules the outbox event.
   *
   * Returns `revokedSessions` so the domain layer can immediately broadcast
   * invalidations over `SessionInvalidationBus` after commit.
   */
  consumePasswordResetTokenAndResetPassword(params: {
    tokenHash: string;
    passwordHash: string;
    nowIso: string;
    maxHistorySize?: number;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ userId: string; revokedSessions: RevokedSessionRef[] }>;

  /**
   * Atomically soft-deletes a user, revokes all their active sessions, and
   * schedules the `account_deleted` outbox event.
   *
   * Returns `revokedSessions` so the domain layer can immediately broadcast
   * invalidations over `SessionInvalidationBus` after commit.
   */
  deleteAccountAndRevokeSessions(params: {
    userId: string;
    nowIso: string;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ revokedSessions: RevokedSessionRef[] }>;

  /**
   * Atomically updates a user's password hash, archives the new hash to
   * password history (pruning oldest entries beyond `maxHistorySize`),
   * revokes all sessions except `currentSessionId`, and schedules the
   * `password_changed` outbox event.
   *
   * Returns `revokedSessions` so the domain layer can immediately broadcast
   * invalidations over `SessionInvalidationBus` after commit.
   */
  changePasswordAndRevokeOtherSessions(params: {
    userId: string;
    passwordHash: string;
    currentSessionId: string;
    nowIso: string;
    previousPasswordHash: string | null;
    maxHistorySize: number;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ revokedSessions: RevokedSessionRef[] }>;
}

export const AUTH_USER_REPOSITORY_PORT = Symbol('AUTH_USER_REPOSITORY_PORT');
