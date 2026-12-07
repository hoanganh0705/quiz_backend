import { Inject, Injectable } from '@nestjs/common';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { users, userSessions } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import { DeletionFailedError } from '@/modules/auth/domain/errors';
import { OUTBOX_PORT } from '@/modules/auth/domain/ports/outbox.port';

import type { DrizzleDB } from '@/core/database/database.module';
import type { OutboxPort } from '@/modules/auth/domain/ports/outbox.port';
import type { RevokedSessionRef } from '@/modules/auth/domain/ports/session-repository.port';

@Injectable()
export class AccountLifecycleRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
  ) {}

  /**
   * Atomically soft-deletes a user and revokes all their active sessions inside
   * a per-user advisory lock, re-verifying row deletion inside the lock to
   * prevent concurrent double-deletion races.
   *
   * @throws {DeletionFailedError} user not found or already deleted
   */
  async deleteAccountAndRevokeSessions(params: {
    userId: string;
    nowIso: string;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ revokedSessions: RevokedSessionRef[] }> {
    const { userId, nowIso, eventPayload } = params;

    const [user] = await this.db
      .select({ userId: users.userId })
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    if (!user) {
      throw new DeletionFailedError('User not found or already deleted');
    }

    const revokedSessions = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);

      const [deletedUser] = await tx
        .update(users)
        .set({ deletedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .returning({ userId: users.userId });

      if (!deletedUser) {
        throw new DeletionFailedError('User not found or already deleted');
      }

      const revoked = await tx
        .update(userSessions)
        .set({ revokedAt: nowIso, lastUsedAt: nowIso })
        .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
        .returning({
          sessionId: userSessions.sessionId,
          jti: userSessions.jti,
          refreshTokenHash: userSessions.refreshTokenHash,
        });

      if (eventPayload) {
        await this.outbox.scheduleEvent(
          { aggregateType: 'account', eventType: 'account_deleted', payload: eventPayload, nowIso },
          tx,
        );
      }

      return revoked;
    });

    return { revokedSessions };
  }
}
