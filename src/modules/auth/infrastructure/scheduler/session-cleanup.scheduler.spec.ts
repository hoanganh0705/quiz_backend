import { SessionCleanupScheduler } from './session-cleanup.scheduler';

import type { PinoLogger } from 'nestjs-pino';
import type { DrizzleDB } from '@/core/database/database.module';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { UserSessionRepository } from '../repositories/user-session.repository';

function makeLogger(): PinoLogger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as PinoLogger;
}

describe('SessionCleanupScheduler', () => {
  function makeScheduler(opts: {
    acquired?: boolean;
    revokedRows?: Array<{ sessionId: string }>;
    deletedCount?: number;
  }) {
    const whereMock = jest.fn().mockResolvedValue({ rowCount: opts.deletedCount ?? 0 });
    const db = {
      delete: jest.fn().mockReturnValue({ where: whereMock }),
    };
    const userSessionRepository = {
      revokeExpiredSessions: jest.fn().mockResolvedValue(opts.revokedRows ?? []),
    };
    const cache = {
      acquireAdvisoryLock: jest.fn().mockResolvedValue(opts.acquired === false ? null : 'tok-1'),
      releaseAdvisoryLock: jest.fn().mockResolvedValue(true),
    };
    const circuit = {
      getCircuitState: jest.fn().mockReturnValue('closed'),
    };
    const logger = makeLogger();

    const scheduler = new SessionCleanupScheduler(
      db as unknown as DrizzleDB,
      userSessionRepository as unknown as UserSessionRepository,
      cache as unknown as CacheProvider,
      circuit,
      undefined,
      logger,
    );

    return { scheduler, db, userSessionRepository, cache, logger };
  }

  it('soft-revokes expired sessions when the distributed lock is acquired', async () => {
    const { scheduler, userSessionRepository, cache } = makeScheduler({
      acquired: true,
      revokedRows: [{ sessionId: 's-1' }, { sessionId: 's-2' }],
    });

    const count = await scheduler.cleanupExpiredSessions();

    expect(count).toBe(2);
    expect(userSessionRepository.revokeExpiredSessions).toHaveBeenCalledTimes(1);
    expect(cache.releaseAdvisoryLock).toHaveBeenCalledWith(
      'auth:cron:sessions_revoke_expired',
      'tok-1',
    );
  });

  it('skips hourly soft-revoke when another replica holds the lock', async () => {
    const { scheduler, userSessionRepository } = makeScheduler({ acquired: false });

    const count = await scheduler.cleanupExpiredSessions();

    expect(count).toBe(0);
    expect(userSessionRepository.revokeExpiredSessions).not.toHaveBeenCalled();
  });

  it('hard-deletes expired/revoked sessions past retention grace period', async () => {
    const { scheduler, db, cache } = makeScheduler({ acquired: true, deletedCount: 5 });

    const deleted = await scheduler.triggerCleanup();

    expect(deleted).toBe(5);
    expect(db.delete).toHaveBeenCalledTimes(1);
    expect(cache.releaseAdvisoryLock).toHaveBeenCalledWith('auth:cron:session_cleanup', 'tok-1');
  });

  it('skips both cron tasks after onModuleDestroy is called', async () => {
    const { scheduler, userSessionRepository, db } = makeScheduler({
      acquired: true,
      revokedRows: [{ sessionId: 's-1' }],
      deletedCount: 3,
    });

    scheduler.onModuleDestroy();

    expect(await scheduler.cleanupExpiredSessions()).toBe(0);
    await scheduler.handleSessionCleanup();
    expect(userSessionRepository.revokeExpiredSessions).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
  });
});
