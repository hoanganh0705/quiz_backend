export type SessionRecord = {
  sessionId: string;
  jti: string;
  userId: string;
  refreshTokenHash: string;
  ipAddress: string | null;
  deviceBrowser: string | null;
  deviceOs: string | null;
  deviceType: string;
  rememberMe: boolean;
  lastUsedAt: string;
  revokedAt: string | null;
  expiresAt: string;
  createdAt?: string;
};

export type RevokedSessionRef = {
  sessionId: string;
  jti: string;
  refreshTokenHash: string;
};

export type CreateSessionWithActiveLimitResult = {
  sessionId: string;
  evictedSessions: RevokedSessionRef[];
};

export type RotateSessionResult =
  | { rotated: true }
  | { rotated: false; reason: 'revoked_or_expired' }
  | { rotated: false; reason: 'already_rotated'; currentSession: SessionRecord };

export interface SessionRepositoryPort {
  createSessionWithActiveLimit(
    data: {
      jti: string;
      userId: string;
      refreshTokenHash: string;
      ipAddress: string | null;
      deviceBrowser: string | null;
      deviceOs: string | null;
      deviceType: string;
      rememberMe: boolean;
      expiresAt: string;
    },
    nowIso: string,
    maxActiveSessionsPerUser: number,
    explicitSessionId?: string,
  ): Promise<CreateSessionWithActiveLimitResult>;

  getSessionByJtiAndUserId(
    jti: string,
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null>;

  findLatestActiveSessionByUserId(userId: string, nowIso: string): Promise<SessionRecord | null>;

  findActiveSessionsByUserId(userId: string, nowIso: string): Promise<SessionRecord[]>;

  findSessionByIdAndUserId(
    sessionId: string,
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null>;

  /**
   * Atomically verifies session state and rotates a session's refresh token
   * inside a `pg_advisory_xact_lock` scoped to `sessionId`.
   *
   * Checks `revoked_at IS NULL`, `expires_at > nowIso`, and `jti === expectedSessionJti`
   * under the lock so concurrent refresh requests or concurrent revocations cannot
   * silently overwrite or resurrect a session.
   */
  rotateSessionWithLock(
    sessionId: string,
    data: {
      expectedSessionJti: string;
      nowIso: string;
      jti: string;
      refreshTokenHash: string;
      ipAddress: string | null;
      deviceBrowser: string | null;
      deviceOs: string | null;
      deviceType: string;
      expiresAt: string;
      lastUsedAt: string;
    },
  ): Promise<RotateSessionResult>;

  revokeSessionsByUserId(userId: string, nowIso: string): Promise<RevokedSessionRef[]>;

  revokeOtherSessionsByUserId(
    userId: string,
    sessionId: string,
    nowIso: string,
  ): Promise<RevokedSessionRef[]>;

  revokeSessionById(
    sessionId: string,
    nowIso: string,
  ): Promise<(RevokedSessionRef & { userId: string }) | null>;

  revokeSessionByJti(
    jti: string,
    nowIso: string,
  ): Promise<(RevokedSessionRef & { userId: string }) | null>;

  revokeSessionByRefreshTokenHash(
    refreshTokenHash: string,
    nowIso: string,
  ): Promise<(RevokedSessionRef & { userId: string }) | null>;

  countActiveSessionsByUserId(userId: string, nowIso: string): Promise<number>;
}

export const SESSION_REPOSITORY_PORT = Symbol('SESSION_REPOSITORY_PORT');
