import { Inject, Injectable } from '@nestjs/common';

import { and, desc, eq, isNull } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { emailVerificationOtps, users } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  IssueEmailVerificationOtpParams,
  VerifyEmailOtpOutcome,
  VerifyEmailWithOtpParams,
} from '@/modules/auth/domain/ports/user-repository.port';
import type { UserVerificationStatusRow } from './user.types';

@Injectable()
export class EmailVerificationRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async issueEmailVerificationOtp(params: IssueEmailVerificationOtpParams): Promise<boolean> {
    const { userId, otpId, otpHash, expiresAtIso, maxAttempts, nowIso } = params;

    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .select({
          userId: users.userId,
          isVerified: users.isVerified,
        })
        .from(users)
        .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
        .for('update')
        .limit(1);

      if (!user || user.isVerified) {
        return false;
      }

      await tx
        .update(emailVerificationOtps)
        .set({
          isActive: false,
          revokedAt: nowIso,
        })
        .where(
          and(
            eq(emailVerificationOtps.userId, userId),
            eq(emailVerificationOtps.isActive, true),
            isNull(emailVerificationOtps.usedAt),
            isNull(emailVerificationOtps.revokedAt),
          ),
        );

      await tx.insert(emailVerificationOtps).values({
        otpId,
        userId,
        otpHash,
        attempts: 0,
        maxAttempts,
        expiresAt: expiresAtIso,
        isActive: true,
      });

      return true;
    });
  }

  async findActiveVerificationStatusByEmail(
    email: string,
  ): Promise<UserVerificationStatusRow | null> {
    const [user] = await this.db
      .select({
        userId: users.userId,
        email: users.email,
        isVerified: users.isVerified,
      })
      .from(users)
      .where(and(notDeleted(users.deletedAt), eq(users.email, email)))
      .limit(1);

    return user ?? null;
  }

  async verifyEmailWithOtp(params: VerifyEmailWithOtpParams): Promise<VerifyEmailOtpOutcome> {
    const { email, nowIso, verifyHash } = params;
    const nowMs = Date.parse(nowIso);

    return this.db.transaction(async (tx) => {
      const [user] = await tx
        .select({
          userId: users.userId,
          isVerified: users.isVerified,
        })
        .from(users)
        .where(and(notDeleted(users.deletedAt), eq(users.email, email)))
        .for('update')
        .limit(1);

      if (!user || user.isVerified) {
        return { status: 'invalid' };
      }

      const [activeOtp] = await tx
        .select({
          otpId: emailVerificationOtps.otpId,
          otpHash: emailVerificationOtps.otpHash,
          attempts: emailVerificationOtps.attempts,
          maxAttempts: emailVerificationOtps.maxAttempts,
          expiresAt: emailVerificationOtps.expiresAt,
        })
        .from(emailVerificationOtps)
        .where(
          and(
            eq(emailVerificationOtps.userId, user.userId),
            eq(emailVerificationOtps.isActive, true),
            isNull(emailVerificationOtps.usedAt),
            isNull(emailVerificationOtps.revokedAt),
          ),
        )
        .for('update')
        .limit(1);

      if (!activeOtp) {
        const [latestOtp] = await tx
          .select({
            otpId: emailVerificationOtps.otpId,
            attempts: emailVerificationOtps.attempts,
            maxAttempts: emailVerificationOtps.maxAttempts,
            expiresAt: emailVerificationOtps.expiresAt,
            usedAt: emailVerificationOtps.usedAt,
          })
          .from(emailVerificationOtps)
          .where(eq(emailVerificationOtps.userId, user.userId))
          .orderBy(desc(emailVerificationOtps.createdAt))
          .limit(1);

        if (latestOtp && !latestOtp.usedAt) {
          if (latestOtp.attempts >= latestOtp.maxAttempts) {
            return {
              status: 'max_attempts',
              userId: user.userId,
              otpId: latestOtp.otpId,
            };
          }
          if (Date.parse(latestOtp.expiresAt) <= nowMs) {
            return {
              status: 'expired',
              userId: user.userId,
              otpId: latestOtp.otpId,
            };
          }
        }

        return { status: 'invalid', userId: user.userId };
      }

      if (Date.parse(activeOtp.expiresAt) <= nowMs) {
        await tx
          .update(emailVerificationOtps)
          .set({
            isActive: false,
            revokedAt: nowIso,
          })
          .where(eq(emailVerificationOtps.otpId, activeOtp.otpId));

        return {
          status: 'expired',
          userId: user.userId,
          otpId: activeOtp.otpId,
        };
      }

      const isMatch = verifyHash({
        otpId: activeOtp.otpId,
        userId: user.userId,
        storedHash: activeOtp.otpHash,
      });

      if (!isMatch) {
        const nextAttempts = activeOtp.attempts + 1;
        const reachedMax = nextAttempts >= activeOtp.maxAttempts;

        await tx
          .update(emailVerificationOtps)
          .set(
            reachedMax
              ? {
                  attempts: nextAttempts,
                  isActive: false,
                  revokedAt: nowIso,
                }
              : {
                  attempts: nextAttempts,
                },
          )
          .where(eq(emailVerificationOtps.otpId, activeOtp.otpId));

        if (reachedMax) {
          return {
            status: 'max_attempts',
            userId: user.userId,
            otpId: activeOtp.otpId,
          };
        }

        return {
          status: 'invalid',
          userId: user.userId,
          otpId: activeOtp.otpId,
        };
      }

      await tx
        .update(emailVerificationOtps)
        .set({
          usedAt: nowIso,
          isActive: false,
        })
        .where(eq(emailVerificationOtps.otpId, activeOtp.otpId));

      await tx
        .update(users)
        .set({
          isVerified: true,
          emailVerifiedAt: nowIso,
        })
        .where(eq(users.userId, user.userId));

      return {
        status: 'verified',
        userId: user.userId,
        otpId: activeOtp.otpId,
      };
    });
  }
}
