import { Inject, Injectable } from '@nestjs/common';

import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { passwordHistory, passwordResetTokens, users, userSessions } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import { InvalidTokenError } from '@/modules/auth/domain/errors';
import { OUTBOX_PORT } from '@/modules/auth/domain/ports/outbox.port';

import type { DrizzleDB } from '@/core/database/database.module';
import type { OutboxPort } from '@/modules/auth/domain/ports/outbox.port';
import type { RevokedSessionRef } from '@/modules/auth/domain/ports/session-repository.port';

@Injectable()
export class PasswordResetTokensRepository {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
  ) {}

  async createPasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: string,
  ): Promise<void> {
    const nowIso = new Date().toISOString();
    await this.db.transaction(async (tx) => {
      await tx
        .update(passwordResetTokens)
        .set({ revokedAt: nowIso, isActive: false })
        .where(
          and(
            eq(passwordResetTokens.userId, userId),
            eq(passwordResetTokens.isActive, true),
            isNull(passwordResetTokens.usedAt),
          ),
        );

      await tx.insert(passwordResetTokens).values({
        userId,
        tokenHash,
        expiresAt,
        isActive: true,
      });
    });
  }

  async findActivePasswordResetTokenByHash(
    tokenHash: string,
    nowIso: string,
  ): Promise<{ userId: string; passwordResetTokenId: string } | null> {
    const [record] = await this.db
      .select({
        userId: passwordResetTokens.userId,
        passwordResetTokenId: passwordResetTokens.passwordResetTokenId,
      })
      .from(passwordResetTokens)
      .innerJoin(users, eq(passwordResetTokens.userId, users.userId))
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          eq(passwordResetTokens.isActive, true),
          sql`${passwordResetTokens.expiresAt} > ${nowIso}`,
          isNull(passwordResetTokens.usedAt),
          isNull(passwordResetTokens.revokedAt),
          notDeleted(users.deletedAt),
        ),
      )
      .limit(1);

    return record ?? null;
  }

  /**
   * Atomically consumes a password-reset token, archives the new password hash
   * into `password_history`, updates the user's password hash, revokes all active
   * sessions, and schedules the outbox event inside a per-user advisory lock.
   *
   * @throws {InvalidTokenError} token not found, expired, revoked, already used, or user deleted
   */
  async consumePasswordResetTokenAndResetPassword(params: {
    tokenHash: string;
    passwordHash: string;
    nowIso: string;
    maxHistorySize?: number;
    eventPayload?: Record<string, unknown>;
  }): Promise<{ userId: string; revokedSessions: RevokedSessionRef[] }> {
    const { tokenHash, passwordHash, nowIso, maxHistorySize, eventPayload } = params;

    const [tokenLookup] = await this.db
      .select({ userId: passwordResetTokens.userId })
      .from(passwordResetTokens)
      .innerJoin(users, eq(passwordResetTokens.userId, users.userId))
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          eq(passwordResetTokens.isActive, true),
          sql`${passwordResetTokens.expiresAt} > ${nowIso}`,
          isNull(passwordResetTokens.usedAt),
          isNull(passwordResetTokens.revokedAt),
          notDeleted(users.deletedAt),
        ),
      )
      .limit(1);

    if (!tokenLookup) {
      throw new InvalidTokenError('Invalid or expired password reset token');
    }

    const userId = tokenLookup.userId;

    const revokedSessions = await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);

      // Re-validate BOTH token state (including revokedAt) and active user inside the lock.
      const [tokenRecord] = await tx
        .select({ userId: passwordResetTokens.userId })
        .from(passwordResetTokens)
        .innerJoin(users, eq(passwordResetTokens.userId, users.userId))
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            eq(passwordResetTokens.isActive, true),
            sql`${passwordResetTokens.expiresAt} > ${nowIso}`,
            isNull(passwordResetTokens.usedAt),
            isNull(passwordResetTokens.revokedAt),
            notDeleted(users.deletedAt),
          ),
        )
        .limit(1);

      if (!tokenRecord) {
        throw new InvalidTokenError('Invalid or expired password reset token');
      }

      const [updatedUser] = await tx
        .update(users)
        .set({ passwordHash, passwordChangedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .returning({ userId: users.userId });

      if (!updatedUser) {
        throw new InvalidTokenError('Invalid or expired password reset token');
      }

      if (maxHistorySize !== undefined && maxHistorySize > 0) {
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

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: nowIso, isActive: false })
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            eq(passwordResetTokens.userId, userId),
            eq(passwordResetTokens.isActive, true),
          ),
        );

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
          {
            aggregateType: 'password_reset',
            eventType: 'password_reset_completed',
            payload: eventPayload,
            nowIso,
          },
          tx,
        );
      }

      return revoked;
    });

    return { userId, revokedSessions };
  }
}
