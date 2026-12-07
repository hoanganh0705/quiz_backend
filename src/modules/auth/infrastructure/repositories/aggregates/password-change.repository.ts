import { Inject, Injectable } from '@nestjs/common';

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { passwordHistory, users, userSessions } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import { UserNotFoundError } from '@/modules/auth/domain/errors';
import { OUTBOX_PORT } from '@/modules/auth/domain/ports/outbox.port';

import type { DrizzleDB } from '@/core/database/database.module';
import type { OutboxPort } from '@/modules/auth/domain/ports/outbox.port';
import type { RevokedSessionRef } from '@/modules/auth/domain/ports/session-repository.port';

@Injectable()
export class PasswordChangeRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
  ) {}

  async getRecentPasswordHashes(userId: string, count: number): Promise<string[]> {
    const rows = await this.db
      .select({ passwordHash: passwordHistory.passwordHash })
      .from(passwordHistory)
      .where(eq(passwordHistory.userId, userId))
      .orderBy(desc(passwordHistory.createdAt))
      .limit(count);

    return rows.map((row) => row.passwordHash);
  }

  /**
   * Atomically updates a user's password hash, records the newly set hash in
   * `password_history` (pruning oldest entries beyond `maxHistorySize`), and
   * revokes all sessions except `currentSessionId` inside a per-user advisory lock.
   *
   * @throws {UserNotFoundError} user not found or already deleted
   */
  async changePasswordAndRevokeOtherSessions(params: {
    userId: string;
    passwordHash: string;
    currentSessionId: string;
    nowIso: string;
    previousPasswordHash: string | null;
    maxHistorySize: number;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ revokedSessions: RevokedSessionRef[] }> {
    const { userId, passwordHash, currentSessionId, nowIso, maxHistorySize, eventPayload } = params;

    const [user] = await this.db
      .select({ userId: users.userId })
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    if (!user) {
      throw new UserNotFoundError('User not found or already deleted');
    }

    const revokedSessions = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);

      const [updatedUser] = await tx
        .update(users)
        .set({ passwordHash, passwordChangedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .returning({ userId: users.userId });

      if (!updatedUser) {
        throw new UserNotFoundError('User not found or already deleted');
      }

      // Consistent convention with registration and reset: archive every newly set hash.
      if (maxHistorySize > 0) {
        await tx.insert(passwordHistory).values({
          userId,
          passwordHash,
          createdAt: nowIso,
        });

        const allEntries = await tx
          .select({ historyId: passwordHistory.historyId })
          .from(passwordHistory)
          .where(eq(passwordHistory.userId, userId))
          .orderBy(desc(passwordHistory.createdAt));

        if (allEntries.length > maxHistorySize) {
          const idsToDelete = allEntries.slice(maxHistorySize).map((e) => e.historyId);
          await tx.delete(passwordHistory).where(inArray(passwordHistory.historyId, idsToDelete));
        }
      }

      const revoked = await tx
        .update(userSessions)
        .set({ revokedAt: nowIso, lastUsedAt: nowIso })
        .where(
          and(
            eq(userSessions.userId, userId),
            isNull(userSessions.revokedAt),
            sql`${userSessions.sessionId} <> ${currentSessionId}`,
          ),
        )
        .returning({
          sessionId: userSessions.sessionId,
          jti: userSessions.jti,
          refreshTokenHash: userSessions.refreshTokenHash,
        });

      if (eventPayload) {
        await this.outbox.scheduleEvent(
          {
            aggregateType: 'account',
            eventType: 'password_changed',
            payload: eventPayload,
            nowIso,
          },
          tx,
        );
      }

      return revoked;
    });

    return { revokedSessions };
  }
}
