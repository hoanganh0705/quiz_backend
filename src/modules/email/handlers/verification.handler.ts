import { Inject, Injectable } from '@nestjs/common';

import { eq, sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { emailConfig, emailVerificationConfig } from '@/core/config';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { emailVerificationOtps, sentVerificationTokens, users } from '@/core/database/schema';

import {
  EMAIL_TRANSPORT_PORT,
  classifyEmailError,
  hashEmailToken,
} from '../domain/ports/email-transport.port';
import { EMAIL_JOB_NAMES } from '../email.constants';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';
import { renderVerificationEmail } from '../templates/verification.template';

import type { EmailConfig, EmailVerificationConfig } from '@/core/config';
import type { DrizzleDB } from '@/core/database/database.module';
import type { EmailTransportPort } from '../domain/ports/email-transport.port';
import type { SendVerificationEmailJobData } from '../email.types';
import type { EmailJobContext, EmailJobHandler } from './email-job.handler';

type StaleOtpSkipReason = 'not_found' | 'user_verified' | 'consumed' | 'revoked' | 'expired';

@Injectable()
export class VerificationEmailHandler implements EmailJobHandler<SendVerificationEmailJobData> {
  readonly jobName = EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL;

  private readonly provider: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly otpTtlSeconds: number;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(emailConfig.KEY) private readonly email: EmailConfig,
    @Inject(emailVerificationConfig.KEY)
    private readonly emailVerification: EmailVerificationConfig,
    @Inject(EMAIL_TRANSPORT_PORT) private readonly transport: EmailTransportPort,
    private readonly resilience: EmailResilienceRunner,
    @InjectPinoLogger(VerificationEmailHandler.name) private readonly logger: PinoLogger,
  ) {
    this.provider = this.email.provider;
    this.fromAddress = this.email.fromAddress;
    this.fromName = this.email.fromName;
    this.otpTtlSeconds = this.emailVerification.otpTtlSeconds;
  }

  private async checkOtpStillValid(otpId: string): Promise<StaleOtpSkipReason | null> {
    const [record] = await this.db
      .select({
        isActive: emailVerificationOtps.isActive,
        usedAt: emailVerificationOtps.usedAt,
        revokedAt: emailVerificationOtps.revokedAt,
        expiresAt: emailVerificationOtps.expiresAt,
        userIsVerified: users.isVerified,
        userDeletedAt: users.deletedAt,
      })
      .from(emailVerificationOtps)
      .innerJoin(users, eq(emailVerificationOtps.userId, users.userId))
      .where(eq(emailVerificationOtps.otpId, otpId))
      .limit(1);

    if (!record || record.userDeletedAt !== null) {
      return 'not_found';
    }
    if (record.userIsVerified) {
      return 'user_verified';
    }
    if (record.usedAt !== null) {
      return 'consumed';
    }
    if (record.revokedAt !== null || !record.isActive) {
      return 'revoked';
    }
    if (Date.parse(record.expiresAt) <= Date.now()) {
      return 'expired';
    }

    return null;
  }

  async process(data: SendVerificationEmailJobData, ctx: EmailJobContext): Promise<void> {
    const { userId, otpId } = data;
    const { correlationId, jobId } = ctx;

    // Authoritative pre-send validity check (runs on initial attempt and every retry).
    const staleReason = await this.checkOtpStillValid(otpId);
    if (staleReason !== null) {
      this.logger.info({
        event: 'email_send_verification_skipped_stale',
        provider: this.provider,
        userId,
        otpId,
        jobId,
        correlationId,
        reason: staleReason,
      });
      return;
    }

    // Key idempotency on unique otpId (not raw 6-digit OTP) to prevent collisions.
    const tokenHash = hashEmailToken(otpId);
    const expiresAt = new Date(Date.now() + this.otpTtlSeconds * 1_000).toISOString();

    const claimed = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(sentVerificationTokens)
        .values({ userId, tokenHash, expiresAt })
        .onConflictDoNothing({ target: sentVerificationTokens.tokenHash })
        .returning({
          sentTokenId: sentVerificationTokens.sentTokenId,
          sentAt: sentVerificationTokens.sentAt,
        });

      if (inserted.length === 0) {
        const existing = await tx
          .select({ sentAt: sentVerificationTokens.sentAt })
          .from(sentVerificationTokens)
          .where(eq(sentVerificationTokens.tokenHash, tokenHash))
          .limit(1);
        return { claimed: null, previouslySentAt: existing[0]?.sentAt ?? null };
      }

      return { claimed: inserted[0], previouslySentAt: null };
    });

    if (!claimed.claimed) {
      this.logger.info({
        event: 'email_send_verification_skipped_duplicate',
        provider: this.provider,
        userId,
        otpId,
        jobId,
        correlationId,
        reason: 'otp_already_sent',
        previouslySentAt: claimed.previouslySentAt,
      });
      return;
    }

    try {
      const { html, subject } = renderVerificationEmail({
        fromName: this.fromName,
        otp: data.otp,
        ttlSeconds: this.otpTtlSeconds,
      });

      await this.transport.send({
        to: data.email,
        subject,
        html,
        idempotencyKey: `verification-${otpId}`,
      });

      this.logger.info({
        event: 'email_send_verification_success',
        provider: this.provider,
        fromAddress: this.fromAddress,
        fromName: this.fromName,
        userId,
        otpId,
        jobId,
        correlationId,
      });
    } catch (error) {
      try {
        await this.db
          .delete(sentVerificationTokens)
          .where(sql`${sentVerificationTokens.sentTokenId} = ${claimed.claimed.sentTokenId}::uuid`);
      } catch (deleteError) {
        this.logger.error({
          event: 'email_send_verification_claim_rollback_failed',
          sentTokenId: claimed.claimed.sentTokenId,
          otpId,
          jobId,
          userId,
          correlationId,
          message: deleteError instanceof Error ? deleteError.message : 'Unknown error',
        });
      }

      this.logger.error({
        event: 'email_send_verification_error',
        errorCode: classifyEmailError(error),
        otpId,
        jobId,
        userId,
        circuitState: this.resilience.getCircuitState(),
        correlationId,
      });
      throw error;
    }
  }
}
