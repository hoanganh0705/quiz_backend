import { EMAIL_JOB_NAMES } from '../email.constants';

import { PaymentReceiptEmailHandler } from './payment-receipt.handler';

import type { PinoLogger } from 'nestjs-pino';
import type { EmailConfig } from '@/core/config';
import type { EmailTransportPort } from '../domain/ports/email-transport.port';
import type { EmailResilienceRunner } from '../resilience/email-resilience.runner';
import type { EmailJobContext } from './email-job.handler';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  }) as unknown as PinoLogger;

const makeEmailConfig = (): EmailConfig => ({
  provider: 'resend',
  fromAddress: 'noreply@example.com',
  fromName: 'QuizApp',
  resendApiKey: 're_test_key',
  sendTimeoutMs: 5_000,
  queueConcurrency: 5,
  nodeEnv: 'test',
  circuitBreaker: { failureThreshold: 5, resetTimeoutMs: 30_000 },
});

describe('PaymentReceiptEmailHandler', () => {
  const makeHandler = (transport?: EmailTransportPort) => {
    const mockTransport: EmailTransportPort = transport ?? {
      send: jest.fn(async () => undefined),
    };
    const resilience = {
      getCircuitState: jest.fn(() => 'closed' as const),
    } as unknown as EmailResilienceRunner;
    const logger = makeLogger();
    const handler = new PaymentReceiptEmailHandler(
      makeEmailConfig(),
      mockTransport,
      resilience,
      logger,
    );
    return { handler, transport: mockTransport, logger };
  };

  const baseData = {
    email: 'buyer@example.com',
    userId: 'user-1',
    kind: 'receipt' as const,
    orderId: 'order-12345678',
    productName: '100 Coins Pack',
    amountMinor: 50_000,
    currency: 'VND',
    coinsDelta: 100,
    occurredAt: '2026-06-01T10:00:00.000Z',
  };

  const ctx: EmailJobContext = {
    jobId: 'job-1',
    correlationId: 'corr-1',
    logger: makeLogger(),
  };

  it('exposes the SEND_PAYMENT_RECEIPT_EMAIL jobName', () => {
    const { handler } = makeHandler();
    expect(handler.jobName).toBe(EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL);
  });

  it('renders and sends payment receipt email with idempotency key', async () => {
    const { handler, transport, logger } = makeHandler();
    await handler.process(baseData, ctx);

    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'buyer@example.com',
        subject: expect.stringContaining('Payment Receipt'),
        idempotencyKey: 'payment-receipt-order-12345678',
      }),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email_send_payment_receipt_success',
        orderId: 'order-12345678',
      }),
    );
  });

  it('logs classified error and rethrows when transport fails', async () => {
    const transport: EmailTransportPort = {
      send: jest.fn(async () => {
        throw new Error('Email sending timed out after 5000ms');
      }),
    };
    const { handler, logger } = makeHandler(transport);

    await expect(handler.process(baseData, ctx)).rejects.toThrow(/timed out/);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'email_send_payment_receipt_error',
        errorCode: 'timeout',
        orderId: 'order-12345678',
      }),
    );
  });
});
