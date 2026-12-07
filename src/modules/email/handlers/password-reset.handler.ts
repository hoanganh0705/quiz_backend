import { Inject, Injectable } from '@nestjs/common';

import { desc, eq } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { emailConfig, passwordResetConfig } from '@/core/config';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { passwordResetTokens } from '@/core/database/schema';

import {
  EMAIL_TRANSPORT_PORT,
  classifyEmailError,
  hashEmailToken,
} from '../domain/ports/email-transport.port';
import { EMAIL_JOB_NAMES } from '../email.constants';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';
import { renderPasswordResetEmail } from '../templates/password-reset.template';

import type { EmailConfig, PasswordResetConfig } from '@/core/config';
import type { DrizzleDB } from '@/core/database/database.module';
import type { EmailTransportPort } from '../domain/ports/email-transport.port';
import type { SendPasswordResetEmailJobData } from '../email.types';
import type { EmailJobContext, EmailJobHandler } from './email-job.handler';

@Injectable()
export class PasswordResetEmailHandler implements EmailJobHandler<SendPasswordResetEmailJobData> {
  readonly jobName = EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL;

  private readonly provider: string;
  private readonly fromAddress: string;
  private readonly fromName: string;
  private readonly passwordResetBaseUrl: string;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(emailConfig.KEY) private readonly email: EmailConfig,
    @Inject(passwordResetConfig.KEY) private readonly passwordReset: PasswordResetConfig,
    @Inject(EMAIL_TRANSPORT_PORT) private readonly transport: EmailTransportPort,
    private readonly resilience: EmailResilienceRunner,
    @InjectPinoLogger(PasswordResetEmailHandler.name) private readonly logger: PinoLogger,
  ) {
    this.provider = this.email.provider;
    this.fromAddress = this.email.fromAddress;
    this.fromName = this.email.fromName;
    this.passwordResetBaseUrl = this.passwordReset.baseUrl.trim();
  }

  async process(data: SendPasswordResetEmailJobData, ctx: EmailJobContext): Promise<void> {
    const userId = data.userId;
    const { correlationId, jobId } = ctx;
    const tokenHash = hashEmailToken(data.token);
    const nowIso = new Date().toISOString();

    const existing = await this.db
      .select({
        usedAt: passwordResetTokens.usedAt,
        revokedAt: passwordResetTokens.revokedAt,
        expiresAt: passwordResetTokens.expiresAt,
      })
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.tokenHash, tokenHash))
      .orderBy(desc(passwordResetTokens.createdAt))
      .limit(1);

    const tokenRow = existing[0];
    if (!tokenRow) {
      this.logger.warn({
        event: 'email_password_reset_token_missing',
        provider: this.provider,
        userId,
        jobId,
        correlationId,
      });
      return;
    }

    if (
      tokenRow.usedAt !== null ||
      tokenRow.revokedAt !== null ||
      new Date(tokenRow.expiresAt).getTime() <= new Date(nowIso).getTime()
    ) {
      this.logger.info({
        event: 'email_password_reset_skipped_inactive',
        provider: this.provider,
        userId,
        jobId,
        correlationId,
        reason: tokenRow.usedAt !== null ? 'token_already_used' : 'token_revoked_or_expired',
      });
      return;
    }

    try {
      const resetUrl = `${this.passwordResetBaseUrl}?token=${encodeURIComponent(data.token)}`;
      const { html, subject } = renderPasswordResetEmail({
        fromName: this.fromName,
        resetUrl,
        ttlSeconds: this.passwordReset.tokenTtlSeconds,
      });

      await this.transport.send({
        to: data.email,
        subject,
        html,
        idempotencyKey: `password-reset-${tokenHash}`,
      });

      this.logger.info({
        event: 'email_send_password_reset_success',
        provider: this.provider,
        fromAddress: this.fromAddress,
        fromName: this.fromName,
        userId,
        jobId,
        correlationId,
      });
    } catch (error) {
      this.logger.error({
        event: 'email_send_password_reset_error',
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
