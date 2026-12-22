import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { and, isNotNull, lt, or, sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import {
  emailVerificationOtps,
  sentVerificationTokens,
  userSessions,
} from '@/core/database/schema/auth/schema';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT, type RedisCircuitPort } from '@/common/ports/redis-circuit.port';

import { UserSessionRepository } from '../repositories/user-session.repository';

import type { DrizzleDB } from '@/core/database/database.module';

const SESSION_REVOKE_LOCK_KEY = 'auth:cron:sessions_revoke_expired';
const SESSION_REVOKE_LOCK_TTL_MS = 2 * 60 * 1000;
const SESSION_REVOKE_JOB = 'auth-session-revoke-expired';

const SESSION_PURGE_LOCK_KEY = 'auth:cron:session_cleanup';
const SESSION_PURGE_LOCK_TTL_MS = 5 * 60 * 1000;
const SESSION_PURGE_JOB = 'auth-session-purge';
const SESSION_RETENTION_GRACE_DAYS = 30;

@Injectable()
export class SessionCleanupScheduler implements OnModuleDestroy {
  private isShuttingDown = false;

  constructor(
    @Inject(DRIZZLE)
    private readonly db: DrizzleDB,
    private readonly userSessionRepository: UserSessionRepository,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT)
    private readonly redisCircuit: RedisCircuitPort,
    @Optional()
    private readonly metrics: MetricsRegistry | undefined,
    @InjectPinoLogger(SessionCleanupScheduler.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  /**
   * Hourly soft-revoke: marks expired sessions with `revokedAt = nowIso`
   * while preserving rows for forensic reuse diagnostics.
   */
  @Cron('0 * * * *')
  async cleanupExpiredSessions(): Promise<number> {
    if (this.isShuttingDown) {
      return 0;
    }

    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: SESSION_REVOKE_LOCK_KEY,
      lockTtlMs: SESSION_REVOKE_LOCK_TTL_MS,
      job: SESSION_REVOKE_JOB,
    });
    if (!lock.acquired) {
      this.logger.debug({
        event: 'auth_session_cleanup_skipped_lock_held',
        reason: lock.reason,
      });
      return 0;
    }

    try {
      const nowIso = new Date().toISOString();
      const revokedRows = await this.userSessionRepository.revokeExpiredSessions(nowIso);

      this.logger.info({
        event: 'auth_session_cleanup_completed',
        affectedSessionsCount: revokedRows.length,
        cleanedAt: nowIso,
      });

      return revokedRows.length;
    } catch (error: unknown) {
      this.logger.error({
        event: 'auth_session_cleanup_failed',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
      return 0;
    } finally {
      await this.cache.releaseAdvisoryLock(SESSION_REVOKE_LOCK_KEY, lock.token);
    }
  }

  /**
   * Daily hard-delete: removes expired or revoked sessions older than the
   * 30-day retention grace period so recent revocations remain auditable.
   */
  @Cron('0 6 * * *')
  async handleSessionCleanup(): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }
    await this.runPurge();
  }

  async triggerCleanup(): Promise<number> {
    return this.runPurge();
  }

  private async runPurge(): Promise<number> {
    const lock = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: SESSION_PURGE_LOCK_KEY,
      lockTtlMs: SESSION_PURGE_LOCK_TTL_MS,
      job: SESSION_PURGE_JOB,
    });
    if (!lock.acquired) {
      this.logger.debug({
        event: 'session_cleanup_skipped_lock_held',
        reason: lock.reason,
      });
      return 0;
    }

    try {
      const cutoffIso = new Date(
        Date.now() - SESSION_RETENTION_GRACE_DAYS * 86_400_000,
      ).toISOString();

      const deletedCount =
        (
          (await this.db
            .delete(userSessions)
            .where(
              or(
                lt(userSessions.expiresAt, cutoffIso),
                and(isNotNull(userSessions.revokedAt), lt(userSessions.revokedAt, cutoffIso)),
              ),
            )) as { rowCount?: number }
        ).rowCount ?? 0;

      const nowIso = new Date().toISOString();
      const verificationTokenBatchSize = 1_000;
      let purgedVerificationTokens = 0;

      while (true) {
        const tokenResult = (await this.db.execute(sql`
          WITH expired AS (
            SELECT sent_token_id
            FROM ${sentVerificationTokens}
            WHERE expires_at < ${nowIso}::timestamptz
            LIMIT ${verificationTokenBatchSize}
          )
          DELETE FROM ${sentVerificationTokens} t
          USING expired e
          WHERE t.sent_token_id = e.sent_token_id
        `)) as { rowCount?: number };

        const batchDeleted = tokenResult.rowCount ?? 0;
        purgedVerificationTokens += batchDeleted;
        if (batchDeleted < verificationTokenBatchSize) {
          break;
        }
      }

      const otpRetentionGraceMs = 3_600_000;
      const otpCutoffIso = new Date(Date.now() - otpRetentionGraceMs).toISOString();
      const otpBatchSize = 1_000;
      let purgedVerificationOtps = 0;

      while (true) {
        const otpResult = (await this.db.execute(sql`
          WITH expired AS (
            SELECT otp_id
            FROM ${emailVerificationOtps}
            WHERE expires_at < ${otpCutoffIso}::timestamptz
               OR (is_active = false AND COALESCE(used_at, revoked_at, created_at) < ${otpCutoffIso}::timestamptz)
            LIMIT ${otpBatchSize}
            FOR UPDATE SKIP LOCKED
          )
          DELETE FROM ${emailVerificationOtps} o
          USING expired e
          WHERE o.otp_id = e.otp_id
        `)) as { rowCount?: number };

        const batchDeleted = otpResult.rowCount ?? 0;
        purgedVerificationOtps += batchDeleted;
        if (batchDeleted < otpBatchSize) {
          break;
        }
      }

      this.logger.info({
        event: 'session_cleanup_complete',
        deletedCount,
        purgedVerificationTokens,
        purgedVerificationOtps,
        retentionGraceDays: SESSION_RETENTION_GRACE_DAYS,
      });

      return deletedCount;
    } catch (error) {
      this.logger.error({
        event: 'session_cleanup_failed',
        error: error instanceof Error ? error.message : String(error),
      });
      return 0;
    } finally {
      await this.cache.releaseAdvisoryLock(SESSION_PURGE_LOCK_KEY, lock.token);
    }
  }
}
