import { Inject, Injectable } from '@nestjs/common';

import { UnrecoverableError } from 'bullmq';
import { Resend } from 'resend';

import { emailConfig } from '@/core/config';

import {
  EmailProviderError,
  type EmailSendRequest,
  type EmailTransportPort,
} from '../domain/ports/email-transport.port';
import { EMAIL_QUEUE_TOKENS } from '../email.constants';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';

import type { EmailConfig } from '@/core/config';

const stripHeaderNewlines = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

const isPermanentClientError = (statusCode: number | null): boolean =>
  statusCode !== null &&
  statusCode >= 400 &&
  statusCode < 500 &&
  statusCode !== 408 &&
  statusCode !== 429;

@Injectable()
export class ResendEmailTransport implements EmailTransportPort {
  private readonly fromAddress: string;
  private readonly fromName: string;

  constructor(
    @Inject(emailConfig.KEY) email: EmailConfig,
    @Inject(EMAIL_QUEUE_TOKENS.RESEND_CLIENT) private readonly resend: Resend,
    private readonly resilience: EmailResilienceRunner,
  ) {
    this.fromAddress = stripHeaderNewlines(email.fromAddress);
    this.fromName = stripHeaderNewlines(email.fromName);
  }

  async send(request: EmailSendRequest): Promise<void> {
    const permanentError = await this.resilience.runWithResilience(async (signal) => {
      const response = await this.resend.emails.send(
        {
          from: `${this.fromName} <${this.fromAddress}>`,
          to: request.to,
          subject: stripHeaderNewlines(request.subject),
          html: request.html,
        },
        {
          signal,
          ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {}),
        },
      );

      if (!response.error) {
        return null;
      }

      const rawError = response.error as {
        statusCode?: number | null;
        name?: string;
        message?: string;
      };
      const statusCode = typeof rawError.statusCode === 'number' ? rawError.statusCode : null;
      const providerCode = typeof rawError.name === 'string' ? rawError.name : 'provider_error';
      const message =
        typeof rawError.message === 'string' && rawError.message.trim().length > 0
          ? rawError.message
          : 'Email provider returned an error';

      if (isPermanentClientError(statusCode)) {
        // Return instead of throwing inside the circuit breaker so invalid
        // client requests (400/422) do not trip the global breaker.
        return new EmailProviderError({
          message,
          statusCode,
          providerCode,
          retryable: false,
        });
      }

      throw new EmailProviderError({
        message,
        statusCode,
        providerCode,
        retryable: true,
      });
    });

    if (permanentError) {
      throw new UnrecoverableError(permanentError.message);
    }
  }
}
