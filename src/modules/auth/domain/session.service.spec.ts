import {
  SessionInvalidationBus,
  type SessionInvalidationEvent,
  type SessionInvalidationHandler,
} from '../infrastructure/session/session-invalidation.bus';

import { SessionService } from './session.service';

import type { PinoLogger } from 'nestjs-pino';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { PubSubProvider } from '@/common/ports/pubsub.provider';
import type { SessionConfig } from '../config/session.config';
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

describe('SessionInvalidationBus (replay, fan-out & JWT-derived TTL)', () => {
  function makeBusCache(): CacheProvider {
    const store = new Map<string, string>();
    return {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      del: jest.fn(async (key: string) => store.delete(key)),
      rpushJson: jest.fn().mockResolvedValue(1),
      lrangeJson: jest.fn().mockResolvedValue([]),
      trimList: jest.fn().mockResolvedValue(1),
      expire: jest.fn().mockResolvedValue(true),
    } as unknown as CacheProvider;
  }

  function makePubSub(): PubSubProvider {
    return {
      publish: jest.fn().mockResolvedValue(1),
      createSubscriber: jest.fn(() => {
        throw new Error('not used in tests');
      }),
    };
  }

  const busConfig = {
    authSessionInvalidationChannel: 'auth:session:invalidation',
  } as unknown as ConstructorParameters<typeof SessionInvalidationBus>[2];

  it('clamps replayRecent limit and degrades to empty array on cache read failure', async () => {
    const cache = makeBusCache();
    const bus = new SessionInvalidationBus(makePubSub(), cache, busConfig, makeLogger());

    await bus.replayRecent(10_000);
    expect(cache.lrangeJson).toHaveBeenCalledWith('auth:session:invalidation:replay', -100, -1);

    (cache.lrangeJson as jest.Mock).mockRejectedValueOnce(new Error('redis down'));
    await expect(bus.replayRecent(50)).resolves.toEqual([]);
  });

  it('dispatches replayed events to all handlers with error isolation', async () => {
    const cache = makeBusCache();
    const events = [
      { kind: 'session' as const, identifier: 's-1', emittedAtMs: 1 },
      { kind: 'jti' as const, identifier: 'j-1', emittedAtMs: 2 },
    ];
    (cache.lrangeJson as jest.Mock).mockResolvedValue(events);

    const bus = new SessionInvalidationBus(makePubSub(), cache, busConfig, makeLogger());
    const bad = jest.fn(() => {
      throw new Error('handler boom');
    });
    const good = jest.fn();
    bus.onInvalidation(bad);
    bus.onInvalidation(good);

    await bus.replayAndDispatch(50);

    expect(bad).toHaveBeenCalledTimes(2);
    expect(good).toHaveBeenCalledTimes(2);
  });

  it('writes replay list once on publish with JWT-derived TTL and does not rewrite on handleMessage', async () => {
    const cache = makeBusCache();
    const bus = new SessionInvalidationBus(makePubSub(), cache, busConfig, makeLogger(), {
      accessExpiresInSeconds: 1800,
    } as never);
    const handler = jest.fn();
    bus.onInvalidation(handler);

    await bus.publish({ kind: 'session', identifier: 's-1', sessionId: 's-1', reason: 'test' });

    expect(cache.rpushJson).toHaveBeenCalledTimes(1);
    expect(cache.trimList).toHaveBeenCalledTimes(1);
    expect(cache.expire).toHaveBeenCalledWith('auth:session:invalidation:replay', 1800);
    expect(bus.denyListTtlMs).toBe(1_800_000);

    (bus as unknown as { handleMessage(raw: string): void }).handleMessage(
      JSON.stringify({ kind: 'session', identifier: 's-1', sessionId: 's-1', emittedAtMs: Date.now() }),
    );
    expect(cache.rpushJson).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
