import { Inject, Injectable } from '@nestjs/common';

import { eq, sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { emailConfig, emailVerificationConfig } from '@/core/config';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { sentVerificationTokens } from '@/core/database/schema';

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

@Injectable()
export class VerificationEmailHandler implements EmailJobHandler<SendVerificationEmailJobData> {
  readonly jobName = EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL;

  private readonly provider: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly verificationBaseUrl: string;
  private readonly tokenTtlSeconds: number;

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
    this.verificationBaseUrl =
      this.emailVerification.baseUrl.trim() ||
      (this.email.nodeEnv === 'production' ? '' : 'http://localhost:3000/verify-email');
    this.tokenTtlSeconds = this.emailVerification.tokenTtlSeconds;
  }

  async process(data: SendVerificationEmailJobData, ctx: EmailJobContext): Promise<void> {
    const userId = data.userId;
    const { correlationId, jobId } = ctx;
    const tokenHash = hashEmailToken(data.token);
    const expiresAt = new Date(Date.now() + this.tokenTtlSeconds * 1000).toISOString();

    const claimed = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(sentVerificationTokens)
        .values({ userId: userId ?? null, tokenHash, expiresAt })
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
        jobId,
        correlationId,
        reason: 'token_already_sent',
        previouslySentAt: claimed.previouslySentAt,
      });
      return;
    }

    try {
      const verificationUrl = `${this.verificationBaseUrl}?token=${encodeURIComponent(data.token)}`;
      const { html, subject } = renderVerificationEmail({
        fromName: this.fromName,
        verificationUrl,
        ttlSeconds: this.tokenTtlSeconds,
      });

      await this.transport.send({
        to: data.email,
        subject,
        html,
        idempotencyKey: `verification-${tokenHash}`,
      });

      this.logger.info({
        event: 'email_send_verification_success',
        provider: this.provider,
        fromAddress: this.fromAddress,
        fromName: this.fromName,
        userId,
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
          jobId,
          userId,
          correlationId,
          message: deleteError instanceof Error ? deleteError.message : 'Unknown error',
        });
      }

      this.logger.error({
        event: 'email_send_verification_error',
        errorCode: classifyEmailError(error),
        jobId,
        userId,
        circuitState: this.resilience.getCircuitState(),
        correlationId,
      });
      throw error;
    }
  }
}
