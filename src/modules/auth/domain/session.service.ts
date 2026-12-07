import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import {
  SessionRevocationRegistry,
  type SessionRevocationChecker,
} from '@/common/guards/session-revocation.registry';

import { SessionConfig } from '../config/session.config';
import {
  SessionInvalidationBus,
  type SessionInvalidationEvent,
} from '../infrastructure/session/session-invalidation.bus';

import { CRYPTO_PROVIDER, type CryptoProvider } from './ports/crypto.provider';
import {
  SESSION_REPOSITORY_PORT,
  type RevokedSessionRef,
  type RotateSessionResult,
  type SessionRecord,
  type SessionRepositoryPort,
} from './ports/session-repository.port';

import type { AuthTokens, SessionRequestContext } from '../types/auth-context.types';

/**
 * Discriminant-keyed identifier for the unified deny-list. Carrying the
 * `kind` tag inside the key avoids the historical "four parallel maps"
 * layout and makes lookups self-documenting at every call site.
 */
export type DeniedIdentifier =
  | { kind: 'session_id'; value: string }
  | { kind: 'jti'; value: string }
  | { kind: 'refresh_token_hash'; value: string };

type UserRevocationWindow = {
  revokedAtMs: number;
  expiresAtMs: number;
};

function toDeniedKey(identifier: DeniedIdentifier): string {
  return `${identifier.kind}:${identifier.value}`;
}

@Injectable()
export class SessionService implements OnModuleInit, OnModuleDestroy {
  // Single deny-list keyed by `kind:value` for per-session/JTI/hash denials.
  private readonly denied = new Map<string, number>();
  // Timestamp-bounded user-level revocations (`all_for_user`): only tokens
  // issued at or before `revokedAtMs` are rejected, so a subsequent fresh
  // login succeeds immediately on EVERY instance without re-enabling old tokens.
  private readonly userRevokedBefore = new Map<string, UserRevocationWindow>();
  private unsubscribeBus: (() => void) | null = null;
  private denyListSweepInterval: NodeJS.Timeout | null = null;
  private readonly revocationChecker: SessionRevocationChecker = (
    sessionId,
    userId,
    tokenIssuedAtSeconds,
  ) => this.isSessionDenied(sessionId, userId, tokenIssuedAtSeconds);

  constructor(
    @Inject(SESSION_REPOSITORY_PORT)
    private readonly userSessionRepository: SessionRepositoryPort,
    private readonly sessionConfig: SessionConfig,
    @Inject(CRYPTO_PROVIDER)
    private readonly cryptoService: CryptoProvider,
    private readonly invalidationBus: SessionInvalidationBus,
    @InjectPinoLogger(SessionService.name)
    private readonly logger: PinoLogger,
    @Optional()
    private readonly revocationRegistry?: SessionRevocationRegistry,
  ) {}

  onModuleInit(): void {
    this.revocationRegistry?.register(this.revocationChecker);
    this.unsubscribeBus = this.invalidationBus.onInvalidation((event) => {
      this.applyInvalidationLocally(event);
    });

    this.denyListSweepInterval = setInterval(() => {
      this.sweepDenyList();
    }, 60_000);
    if (typeof this.denyListSweepInterval.unref === 'function') {
      this.denyListSweepInterval.unref();
    }
  }

  onModuleDestroy(): void {
    this.revocationRegistry?.unregister(this.revocationChecker);
    this.unsubscribeBus?.();
    this.unsubscribeBus = null;
    if (this.denyListSweepInterval) {
      clearInterval(this.denyListSweepInterval);
      this.denyListSweepInterval = null;
    }
    this.denied.clear();
    this.userRevokedBefore.clear();
  }

  private getRefreshTokenExpiresAtIso(rememberMe: boolean = false): string {
    const ttlMs = this.sessionConfig.getRefreshTtlMs(rememberMe);
    return new Date(Date.now() + ttlMs).toISOString();
  }

  private getNowIso(): string {
    return new Date().toISOString();
  }

  private applyInvalidationLocally(event: SessionInvalidationEvent): void {
    const expiresAtMs = event.emittedAtMs + this.invalidationBus.denyListTtlMs;
    const now = Date.now();
    if (expiresAtMs <= now) {
      return;
    }

    if (event.sessionId) {
      this.denied.set(toDeniedKey({ kind: 'session_id', value: event.sessionId }), expiresAtMs);
    }
    if (event.jti) {
      this.denied.set(toDeniedKey({ kind: 'jti', value: event.jti }), expiresAtMs);
    }
    if (event.refreshTokenHash) {
      this.denied.set(
        toDeniedKey({ kind: 'refresh_token_hash', value: event.refreshTokenHash }),
        expiresAtMs,
      );
    }
    if (event.kind === 'all_for_user' && event.identifier) {
      const existing = this.userRevokedBefore.get(event.identifier);
      this.userRevokedBefore.set(event.identifier, {
        revokedAtMs: Math.max(existing?.revokedAtMs ?? 0, event.emittedAtMs),
        expiresAtMs: Math.max(existing?.expiresAtMs ?? 0, expiresAtMs),
      });
    }
  }

  private sweepDenyList(): void {
    const now = Date.now();
    for (const [key, expiresAt] of this.denied) {
      if (expiresAt <= now) {
        this.denied.delete(key);
      }
    }
    for (const [userId, window] of this.userRevokedBefore) {
      if (window.expiresAtMs <= now) {
        this.userRevokedBefore.delete(userId);
      }
    }
  }

  private isDenied(key: DeniedIdentifier): boolean {
    const mapKey = toDeniedKey(key);
    const expiresAt = this.denied.get(mapKey);
    if (expiresAt === undefined) return false;
    if (expiresAt <= Date.now()) {
      this.denied.delete(mapKey);
      return false;
    }
    return true;
  }

  private isUserTokenRevoked(userId: string, tokenIssuedAtSeconds?: number): boolean {
    const window = this.userRevokedBefore.get(userId);
    if (!window) return false;
    if (window.expiresAtMs <= Date.now()) {
      this.userRevokedBefore.delete(userId);
      return false;
    }
    if (typeof tokenIssuedAtSeconds === 'number' && Number.isFinite(tokenIssuedAtSeconds)) {
      // JWT `iat` has 1-second resolution; compare against floor(revokedAtMs / 1000)
      // so tokens minted before or in the exact revocation second are denied while
      // tokens minted strictly after are accepted across all instances.
      return tokenIssuedAtSeconds <= Math.floor(window.revokedAtMs / 1_000);
    }
    return true;
  }

  private isDeniedSessionId(sessionId: string): boolean {
    return this.isDenied({ kind: 'session_id', value: sessionId });
  }

  private isDeniedJti(jti: string): boolean {
    return this.isDenied({ kind: 'jti', value: jti });
  }

  isSessionDenied(sessionId: string, userId?: string, tokenIssuedAtSeconds?: number): boolean {
    if (sessionId && this.isDeniedSessionId(sessionId)) return true;
    if (userId && this.isUserTokenRevoked(userId, tokenIssuedAtSeconds)) return true;
    return false;
  }

  isJtiDenied(jti: string): boolean {
    return this.isDeniedJti(jti);
  }

  async notifySessionsRevoked(revokedSessions: RevokedSessionRef[], reason: string): Promise<void> {
    if (revokedSessions.length === 0) return;

    await Promise.all(
      revokedSessions.map((item) =>
        this.invalidationBus.publish({
          kind: 'session',
          identifier: item.sessionId,
          sessionId: item.sessionId,
          jti: item.jti,
          refreshTokenHash: item.refreshTokenHash,
          reason,
        }),
      ),
    );
  }

  async notifyAllUserSessionsRevoked(
    userId: string,
    revokedSessions: RevokedSessionRef[],
    reason: string,
  ): Promise<void> {
    // Publish BOTH user-level timestamp revocation (covers any in-flight tokens
    // without waiting on per-row fanout) AND per-session invalidations so every
    // revoked sessionId / JTI remains denied even after the user logs back in.
    await Promise.all([
      this.invalidationBus.publish({
        kind: 'all_for_user',
        identifier: userId,
        reason,
      }),
      ...revokedSessions.map((item) =>
        this.invalidationBus.publish({
          kind: 'session',
          identifier: item.sessionId,
          sessionId: item.sessionId,
          jti: item.jti,
          refreshTokenHash: item.refreshTokenHash,
          reason,
        }),
      ),
    ]);
  }

  async createSession(
    userId: string,
    refreshToken: string,
    refreshTokenJti: string,
    context: SessionRequestContext,
    explicitSessionId?: string,
    rememberMe: boolean = false,
  ): Promise<string> {
    const refreshTokenHash = this.cryptoService.hashSha256(refreshToken);
    const expiresAt = this.getRefreshTokenExpiresAtIso(rememberMe);
    const nowIso = this.getNowIso();

    const { sessionId, evictedSessions } =
      await this.userSessionRepository.createSessionWithActiveLimit(
        {
          jti: refreshTokenJti,
          userId,
          refreshTokenHash,
          ipAddress: context.ipAddress,
          deviceBrowser: context.deviceBrowser,
          deviceOs: context.deviceOs,
          deviceType: context.deviceType,
          rememberMe,
          expiresAt,
        },
        nowIso,
        this.sessionConfig.maxActiveSessionsPerUser,
        explicitSessionId,
      );

    if (evictedSessions.length > 0) {
      await this.notifySessionsRevoked(evictedSessions, 'max_active_sessions_eviction');
    }

    return sessionId;
  }

  async getSessionByJtiAndUserId(
    jti: string,
    userId: string,
    nowIso: string,
    tokenIssuedAtSeconds?: number,
  ): Promise<SessionRecord | null> {
    if (this.isDeniedJti(jti) || this.isUserTokenRevoked(userId, tokenIssuedAtSeconds)) {
      return null;
    }
    return this.userSessionRepository.getSessionByJtiAndUserId(jti, userId, nowIso);
  }

  async findLatestActiveSessionByUserId(
    userId: string,
    nowIso: string,
    tokenIssuedAtSeconds?: number,
  ): Promise<SessionRecord | null> {
    if (this.isUserTokenRevoked(userId, tokenIssuedAtSeconds)) {
      return null;
    }
    return this.userSessionRepository.findLatestActiveSessionByUserId(userId, nowIso);
  }

  async findActiveSessionsByUserId(userId: string): Promise<SessionRecord[]> {
    return this.userSessionRepository.findActiveSessionsByUserId(userId, this.getNowIso());
  }

  async findSessionByIdAndUserId(
    sessionId: string,
    userId: string,
    tokenIssuedAtSeconds?: number,
  ): Promise<SessionRecord | null> {
    if (
      this.isDeniedSessionId(sessionId) ||
      (tokenIssuedAtSeconds !== undefined && this.isUserTokenRevoked(userId, tokenIssuedAtSeconds))
    ) {
      return null;
    }
    return this.userSessionRepository.findSessionByIdAndUserId(sessionId, userId, this.getNowIso());
  }

  async rotateSession(
    sessionId: string,
    expectedSessionJti: string,
    tokens: AuthTokens,
    context: SessionRequestContext,
    nowIso: string,
    rememberMe: boolean = false,
  ): Promise<RotateSessionResult> {
    const nextRefreshTokenHash = this.cryptoService.hashSha256(tokens.refreshToken);
    const expiresAt = this.getRefreshTokenExpiresAtIso(rememberMe);

    return this.userSessionRepository.rotateSessionWithLock(sessionId, {
      expectedSessionJti,
      nowIso,
      jti: tokens.refreshTokenJti,
      refreshTokenHash: nextRefreshTokenHash,
      ipAddress: context.ipAddress,
      deviceBrowser: context.deviceBrowser,
      deviceOs: context.deviceOs,
      deviceType: context.deviceType,
      expiresAt,
      lastUsedAt: nowIso,
    });
  }

  async revokeAllActiveSessions(userId: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeSessionsByUserId(userId, nowIso);
    if (revoked.length === 0) return;

    await this.notifyAllUserSessionsRevoked(userId, revoked, 'revoke_all_active_sessions');
  }

  async revokeOtherActiveSessions(userId: string, sessionId: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeOtherSessionsByUserId(
      userId,
      sessionId,
      nowIso,
    );
    await this.notifySessionsRevoked(revoked, 'revoke_other_active_sessions');
  }

  async revokeOtherActiveSessionsAndReturnCount(
    userId: string,
    currentSessionId: string,
  ): Promise<number> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeOtherSessionsByUserId(
      userId,
      currentSessionId,
      nowIso,
    );

    await this.notifySessionsRevoked(revoked, 'revoke_other_active_sessions_with_count');
    return revoked.length;
  }

  async revokeSessionById(sessionId: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeSessionById(sessionId, nowIso);
    if (!revoked) return;

    await this.invalidationBus.publish({
      kind: 'session',
      identifier: revoked.sessionId,
      sessionId: revoked.sessionId,
      jti: revoked.jti,
      refreshTokenHash: revoked.refreshTokenHash,
      reason: 'revoke_session_by_id',
    });
  }

  async revokeSessionByJti(jti: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeSessionByJti(jti, nowIso);
    if (!revoked) return;

    await this.invalidationBus.publish({
      kind: 'jti',
      identifier: revoked.jti,
      sessionId: revoked.sessionId,
      jti: revoked.jti,
      refreshTokenHash: revoked.refreshTokenHash,
      reason: 'revoke_session_by_jti',
    });
  }

  async revokeSessionByRefreshTokenHash(refreshTokenHash: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeSessionByRefreshTokenHash(
      refreshTokenHash,
      nowIso,
    );
    if (!revoked) return;

    await this.invalidationBus.publish({
      kind: 'refresh_token_hash',
      identifier: revoked.refreshTokenHash,
      sessionId: revoked.sessionId,
      jti: revoked.jti,
      refreshTokenHash: revoked.refreshTokenHash,
      reason: 'revoke_session_by_refresh_token_hash',
    });
  }

  async countActiveSessionsByUserId(userId: string): Promise<number> {
    const nowIso = this.getNowIso();
    return this.userSessionRepository.countActiveSessionsByUserId(userId, nowIso);
  }
}
