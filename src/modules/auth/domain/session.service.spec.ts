import { SessionService } from './session.service';

import type { PinoLogger } from 'nestjs-pino';
import type { SessionConfig } from '../config/session.config';
import type {
  SessionInvalidationBus,
  SessionInvalidationEvent,
  SessionInvalidationHandler,
} from '../infrastructure/session/session-invalidation.bus';
import type { CryptoProvider } from './ports/crypto.provider';
import type { SessionRepositoryPort } from './ports/session-repository.port';

function makeLogger(): PinoLogger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as PinoLogger;
}

describe('SessionService — multi-instance revocation & TTL alignment', () => {
  it('denies pre-revocation tokens while immediately accepting tokens minted after all_for_user revocation', () => {
    let busHandler: SessionInvalidationHandler | null = null;
    const invalidationBus = {
      denyListTtlMs: 900_000,
      onInvalidation: jest.fn((fn: SessionInvalidationHandler) => {
        busHandler = fn;
        return jest.fn();
      }),
      publish: jest.fn().mockResolvedValue(1),
    } as unknown as SessionInvalidationBus;

    const repo = {} as SessionRepositoryPort;
    const sessionConfig = {
      maxActiveSessionsPerUser: 5,
      getRefreshTtlMs: jest.fn((rememberMe: boolean) => (rememberMe ? 30 * 86400_000 : 86400_000)),
    } as unknown as SessionConfig;
    const crypto = { hashSha256: jest.fn((v: string) => `hash:${v}`) } as CryptoProvider;

    const service = new SessionService(repo, sessionConfig, crypto, invalidationBus, makeLogger());
    service.onModuleInit();

    const revokeTimeMs = Date.now();
    const revokeSec = Math.floor(revokeTimeMs / 1000);

    const event: SessionInvalidationEvent = {
      kind: 'all_for_user',
      identifier: 'user-1',
      emittedAtMs: revokeTimeMs,
    };
    busHandler!(event);

    // Token issued before or during revocation second is denied.
    expect(service.isSessionDenied('old-sess', 'user-1', revokeSec - 5)).toBe(true);
    expect(service.isSessionDenied('old-sess', 'user-1', revokeSec)).toBe(true);

    // Token issued after revocation second is accepted on every replica without local delete hacks.
    expect(service.isSessionDenied('new-sess', 'user-1', revokeSec + 1)).toBe(false);

    service.onModuleDestroy();
  });

  it('publishes per-session invalidations when createSession evicts oldest sessions and uses configured TTL', async () => {
    const invalidationBus = {
      denyListTtlMs: 900_000,
      onInvalidation: jest.fn(() => jest.fn()),
      publish: jest.fn().mockResolvedValue(1),
    } as unknown as SessionInvalidationBus;

    const repo = {
      createSessionWithActiveLimit: jest.fn().mockResolvedValue({
        sessionId: 'sess-new',
        evictedSessions: [{ sessionId: 'sess-old', jti: 'jti-old', refreshTokenHash: 'hash-old' }],
      }),
    } as unknown as SessionRepositoryPort;

    const sessionConfig = {
      maxActiveSessionsPerUser: 5,
      getRefreshTtlMs: jest.fn((rememberMe: boolean) => (rememberMe ? 30 * 86400_000 : 86400_000)),
    } as unknown as SessionConfig;
    const crypto = { hashSha256: jest.fn((v: string) => `hash:${v}`) } as CryptoProvider;

    const service = new SessionService(repo, sessionConfig, crypto, invalidationBus, makeLogger());

    const sessionId = await service.createSession(
      'user-1',
      'raw-refresh',
      'jti-new',
      {
        ipAddress: '127.0.0.1',
        userAgent: 'UA',
        deviceBrowser: 'chrome',
        deviceOs: 'linux',
        deviceType: 'desktop',
      },
      'sess-new',
      true,
    );

    expect(sessionId).toBe('sess-new');
    expect(sessionConfig.getRefreshTtlMs).toHaveBeenCalledWith(true);
    expect(repo.createSessionWithActiveLimit).toHaveBeenCalledWith(
      expect.objectContaining({ rememberMe: true }),
      expect.any(String),
      5,
      'sess-new',
    );
    expect(invalidationBus.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'session',
        sessionId: 'sess-old',
        jti: 'jti-old',
        reason: 'max_active_sessions_eviction',
      }),
    );
  });
});
