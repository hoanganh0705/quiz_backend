import { Inject, Injectable } from '@nestjs/common';
import { Resend } from 'resend';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { emailConfig, type EmailConfig } from '@/core/config';
import { EMAIL_JOB_NAMES, EMAIL_QUEUE_TOKENS } from '../email.constants';
import type { SendPaymentReceiptEmailJobData } from '../email.types';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';
import { renderPaymentReceiptEmail } from '../templates/payment-receipt.template';
import type { EmailJobContext, EmailJobHandler } from './email-job.handler';

@Injectable()
export class PaymentReceiptEmailHandler implements EmailJobHandler<SendPaymentReceiptEmailJobData> {
  readonly jobName = EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL;

  private readonly provider: string;
  private readonly fromAddress: string;
  private readonly fromName: string;

  constructor(
    @Inject(emailConfig.KEY) private readonly email: EmailConfig,
    @Inject(EMAIL_QUEUE_TOKENS.RESEND_CLIENT) private readonly resend: Resend,
    private readonly resilience: EmailResilienceRunner,
    @InjectPinoLogger(PaymentReceiptEmailHandler.name) private readonly logger: PinoLogger,
  ) {
    this.provider = this.email.provider;
    this.fromAddress = this.email.fromAddress;
    this.fromName = this.email.fromName;
  }

  async process(data: SendPaymentReceiptEmailJobData, ctx: EmailJobContext): Promise<void> {
    const { correlationId, jobId } = ctx;
    const { subject, html } = renderPaymentReceiptEmail({
      fromName: this.fromName,
      kind: data.kind,
      orderId: data.orderId,
      productName: data.productName,
      amountMinor: data.amountMinor,
      currency: data.currency,
      coinsDelta: data.coinsDelta,
      occurredAt: data.occurredAt,
    });

    await this.resilience.runWithResilience((signal) =>
      this.sendViaProvider(data.email, subject, html, signal),
    );

    this.logger.info({
      event: 'email_send_payment_receipt_success',
      provider: this.provider,
      kind: data.kind,
      orderId: data.orderId,
      userId: data.userId,
      jobId,
      correlationId,
    });
  }

  private async sendViaProvider(
    email: string,
    subject: string,
    html: string,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.resend.emails.send(
      {
        from: `${this.fromName} <${this.fromAddress}>`,
        to: email,
        subject,
        html,
      },
      { signal },
    );
    if (response.error) {
      throw new Error('Email provider returned an error');
    }
  }
}
