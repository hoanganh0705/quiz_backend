import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { emailConfig } from '@/core/config';

import { EMAIL_TRANSPORT_PORT, classifyEmailError } from '../domain/ports/email-transport.port';
import { EMAIL_JOB_NAMES } from '../email.constants';
import { EmailResilienceRunner } from '../resilience/email-resilience.runner';
import { renderPaymentReceiptEmail } from '../templates/payment-receipt.template';

import type { EmailConfig } from '@/core/config';
import type { EmailTransportPort } from '../domain/ports/email-transport.port';
import type { SendPaymentReceiptEmailJobData } from '../email.types';
import type { EmailJobContext, EmailJobHandler } from './email-job.handler';

@Injectable()
export class PaymentReceiptEmailHandler implements EmailJobHandler<SendPaymentReceiptEmailJobData> {
  readonly jobName = EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL;

  private readonly provider: string;
  private readonly fromName: string;

  constructor(
    @Inject(emailConfig.KEY) private readonly email: EmailConfig,
    @Inject(EMAIL_TRANSPORT_PORT) private readonly transport: EmailTransportPort,
    private readonly resilience: EmailResilienceRunner,
    @InjectPinoLogger(PaymentReceiptEmailHandler.name) private readonly logger: PinoLogger,
  ) {
    this.provider = this.email.provider;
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

    try {
      await this.transport.send({
        to: data.email,
        subject,
        html,
        idempotencyKey: `payment-${data.kind}-${data.orderId}`,
      });

      this.logger.info({
        event: 'email_send_payment_receipt_success',
        provider: this.provider,
        kind: data.kind,
        orderId: data.orderId,
        userId: data.userId,
        jobId,
        correlationId,
      });
    } catch (error) {
      this.logger.error({
        event: 'email_send_payment_receipt_error',
        errorCode: classifyEmailError(error),
        kind: data.kind,
        orderId: data.orderId,
        jobId,
        userId: data.userId,
        circuitState: this.resilience.getCircuitState(),
        correlationId,
      });
      throw error;
    }
  }
}
