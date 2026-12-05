import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import {
  SessionRevocationRegistry,
  type SessionRevocationChecker,
} from '@/common/guards/session-revocation.registry';
import { SessionConfig } from '../config/session.config';
import type { AuthTokens, SessionRequestContext } from '../types/auth-context.types';
import { CRYPTO_PROVIDER, type CryptoProvider } from './ports/crypto.provider';
import {
  SESSION_REPOSITORY_PORT,
  type SessionRepositoryPort,
  type SessionRecord,
} from './ports/session-repository.port';
import {
  SessionInvalidationBus,
  type SessionInvalidationEvent,
} from '../infrastructure/session/session-invalidation.bus';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

/**
 * Discriminant-keyed identifier for the unified deny-list. Carrying the
 * `kind` tag inside the key avoids the historical "four parallel maps"
 * layout and makes lookups self-documenting at every call site.
 */
export type DeniedIdentifier =
  | { kind: 'user'; value: string }
  | { kind: 'session_id'; value: string }
  | { kind: 'jti'; value: string }
  | { kind: 'refresh_token_hash'; value: string };

function toDeniedKey(identifier: DeniedIdentifier): string {
  return `${identifier.kind}:${identifier.value}`;
}

@Injectable()
export class SessionService implements OnModuleInit, OnModuleDestroy {
  // Single deny-list keyed by a canonical `kind:value` string so lookups
  // match by value rather than object reference. Each entry carries its
  // absolute expiry timestamp so the read path can self-prune on lookup.
  private readonly denied = new Map<string, number>();
  private unsubscribeBus: (() => void) | null = null;
  private denyListSweepInterval: NodeJS.Timeout | null = null;
  private readonly revocationChecker: SessionRevocationChecker = (sessionId, userId) =>
    this.isSessionDenied(sessionId, userId);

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
    // Subscribe to the cross-instance invalidation bus. When a peer
    // instance revokes a session, the bus dispatches a typed event
    // here and we add the identifier to the local deny-list. The
    // read paths short-circuit on the deny-list before hitting the
    // database, so a revoked session is rejected immediately on
    // every instance, not just the one that issued the revocation.
    this.unsubscribeBus = this.invalidationBus.onInvalidation((event) => {
      this.applyInvalidationLocally(event);
    });

    // Periodically sweep expired entries from the deny-list. The
    // bus gives us a TTL for each entry, so the Map only ever
    // holds entries that are still in their validity window.
    // Without the sweep, a long-running instance would accumulate
    // entries indefinitely. 60-second cadence is a trade-off
    // between memory and sweep overhead.
    this.denyListSweepInterval = setInterval(() => {
      this.sweepDenyList();
    }, 60_000);
    // Don't keep the process alive just to sweep the deny-list.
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
  }

  private getRefreshTokenExpiresAtIso(rememberMe: boolean = false): string {
    const ttlMs = rememberMe
      ? 30 * 24 * 60 * 60 * 1000 // 30 days
      : 24 * 60 * 60 * 1000; // 1 day
    return new Date(Date.now() + ttlMs).toISOString();
  }

  private getNowIso(): string {
    return new Date().toISOString();
  }

  /**
   * Apply a single invalidation event to the in-process deny-list.
   * Called for every event received on the pub/sub channel,
   * including events emitted by the local instance (the bus is
   * a fan-out — there is no "skip the publisher" optimization
   * because the cost of a few extra Map writes is negligible
   * compared to the cost of an instance missing its own
   * revocation).
   */
  private applyInvalidationLocally(event: SessionInvalidationEvent): void {
    const expiresAtMs = event.emittedAtMs + this.invalidationBus.denyListTtlMs;
    const now = Date.now();
    if (expiresAtMs <= now) {
      // Already expired by the time we received it; nothing to do.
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
      this.denied.set(toDeniedKey({ kind: 'user', value: event.identifier }), expiresAtMs);
    }
  }

  private sweepDenyList(): void {
    const now = Date.now();
    for (const [key, expiresAt] of this.denied) {
      if (expiresAt <= now) {
        this.denied.delete(key);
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

  private isDeniedUser(userId: string): boolean {
    return this.isDenied({ kind: 'user', value: userId });
  }

  private isDeniedSessionId(sessionId: string): boolean {
    return this.isDenied({ kind: 'session_id', value: sessionId });
  }

  private isDeniedJti(jti: string): boolean {
    return this.isDenied({ kind: 'jti', value: jti });
  }

  isSessionDenied(sessionId: string, userId?: string): boolean {
    if (this.isDeniedSessionId(sessionId)) return true;
    if (userId && this.isDeniedUser(userId)) return true;
    return false;
  }

  isJtiDenied(jti: string): boolean {
    return this.isDeniedJti(jti);
  }

  private isDeniedRefreshTokenHash(hash: string): boolean {
    return this.isDenied({ kind: 'refresh_token_hash', value: hash });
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

    // Clear any prior user-level deny entry (e.g. from a recent logout-all)
    // so the newly created session is immediately usable.
    this.denied.delete(toDeniedKey({ kind: 'user', value: userId }));

    return this.userSessionRepository.createSessionWithActiveLimit(
      {
        jti: refreshTokenJti,
        userId,
        refreshTokenHash,
        ipAddress: context.ipAddress,
        deviceBrowser: context.deviceBrowser,
        deviceOs: context.deviceOs,
        deviceType: context.deviceType,
        expiresAt,
      },
      nowIso,
      this.sessionConfig.maxActiveSessionsPerUser,
      explicitSessionId,
    );
  }

  async getSessionByJtiAndUserId(
    jti: string,
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null> {
    if (this.isDeniedJti(jti) || this.isDeniedUser(userId)) {
      return null;
    }
    return this.userSessionRepository.getSessionByJtiAndUserId(jti, userId, nowIso);
  }

  async findLatestActiveSessionByUserId(
    userId: string,
    nowIso: string,
  ): Promise<SessionRecord | null> {
    if (this.isDeniedUser(userId)) {
      return null;
    }
    return this.userSessionRepository.findLatestActiveSessionByUserId(userId, nowIso);
  }

  async findActiveSessionsByUserId(userId: string): Promise<SessionRecord[]> {
    if (this.isDeniedUser(userId)) {
      return [];
    }
    return this.userSessionRepository.findActiveSessionsByUserId(userId, this.getNowIso());
  }

  async findSessionByIdAndUserId(sessionId: string, userId: string): Promise<SessionRecord | null> {
    if (this.isDeniedSessionId(sessionId) || this.isDeniedUser(userId)) {
      return null;
    }
    return this.userSessionRepository.findSessionByIdAndUserId(sessionId, userId, this.getNowIso());
  }

  async rotateSession(
    sessionId: string,
    tokens: AuthTokens,
    context: SessionRequestContext,
    nowIso: string,
    rememberMe: boolean = false,
  ): Promise<void> {
    const nextRefreshTokenHash = this.cryptoService.hashSha256(tokens.refreshToken);
    const expiresAt = this.getRefreshTokenExpiresAtIso(rememberMe);

    // Uses rotateSessionWithLock which holds pg_advisory_xact_lock(hashtext(sessionId))
    // for the duration of the transaction — preventing concurrent refresh requests for
    // the same session from racing and overwriting each other's token hash.
    await this.userSessionRepository.rotateSessionWithLock(sessionId, {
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

    // The `all_for_user` event is the single signal that every
    // session for the user is now invalid. Subscribers react once per
    // user instead of once per revoked session.
    await this.invalidationBus.publish({
      kind: 'all_for_user',
      identifier: userId,
      reason: 'revoke_all_active_sessions',
    });
  }

  async revokeOtherActiveSessions(userId: string, sessionId: string): Promise<void> {
    const nowIso = this.getNowIso();
    const revoked = await this.userSessionRepository.revokeOtherSessionsByUserId(
      userId,
      sessionId,
      nowIso,
    );
    if (revoked.length === 0) return;

    // Publish per-session invalidations ONLY for the revoked sessions so the
    // caller's current session (and user-level lookups) remain valid.
    await Promise.all(
      revoked.map((item) =>
        this.invalidationBus.publish({
          kind: 'session',
          identifier: item.sessionId,
          sessionId: item.sessionId,
          jti: item.jti,
          refreshTokenHash: item.refreshTokenHash,
          reason: 'revoke_other_active_sessions',
        }),
      ),
    );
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

    if (revoked.length > 0) {
      await Promise.all(
        revoked.map((item) =>
          this.invalidationBus.publish({
            kind: 'session',
            identifier: item.sessionId,
            sessionId: item.sessionId,
            jti: item.jti,
            refreshTokenHash: item.refreshTokenHash,
            reason: 'revoke_other_active_sessions_with_count',
          }),
        ),
      );
    }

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
