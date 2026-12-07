import type { Queue } from 'bullmq';
import type { PinoLogger } from 'nestjs-pino';
import { EmailService } from './email.service';
import { EMAIL_JOB_NAMES } from './email.constants';
import type { SendPasswordResetEmailJobData, SendVerificationEmailJobData } from './email.types';
import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import { DEFAULT_BULLMQ_JOB_OPTIONS } from '@/core/queues/bullmq.config';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  }) as unknown as PinoLogger;

interface QueueCall {
  readonly name: string;
  readonly data: SendVerificationEmailJobData | SendPasswordResetEmailJobData;
}

const makeQueue = (
  opts: { failOn?: string } = {},
): {
  queue: Queue<SendVerificationEmailJobData | SendPasswordResetEmailJobData>;
  calls: QueueCall[];
} => {
  const calls: QueueCall[] = [];
  const queue = {
    add: jest.fn(
      async (name: string, data: SendVerificationEmailJobData | SendPasswordResetEmailJobData) => {
        if (opts.failOn === name) {
          throw new Error('redis down');
        }
        calls.push({ name, data });
        return { id: `job-${calls.length}`, name };
      },
    ),
    close: jest.fn(async () => undefined),
  } as unknown as Queue<SendVerificationEmailJobData | SendPasswordResetEmailJobData>;
  return { queue, calls };
};

describe('EmailService', () => {
  describe('enqueueVerificationEmail', () => {
    it('adds a verification job with the captured correlation ID and retry policy', async () => {
      const captured = createCorrelationId();
      await correlationIdStorage.run({ correlationId: captured }, async () => {
        const { queue, calls } = makeQueue();
        const service = new EmailService(queue, makeLogger());
        await service.enqueueVerificationEmail('user@example.com', 'token-123', 'user-1');

        expect(calls).toHaveLength(1);
        expect(calls[0].name).toBe(EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL);
        expect(calls[0].data).toMatchObject({
          email: 'user@example.com',
          token: 'token-123',
          userId: 'user-1',
          correlationId: captured,
        });
      });
    });

    it('mints a fresh correlation ID when called outside an HTTP request', async () => {
      const { queue, calls } = makeQueue();
      const service = new EmailService(queue, makeLogger());
      await service.enqueueVerificationEmail('user@example.com', 'token-123');

      expect(calls[0].data.correlationId).toMatch(/^[0-9a-f-]{36}$/);
    });

    it('logs the enqueue event with the job ID and correlation ID', async () => {
      const logger = makeLogger();
      const { queue } = makeQueue();
      const service = new EmailService(queue, logger);

      await service.enqueueVerificationEmail('user@example.com', 't', 'user-1');

      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'email_job_enqueued',
          jobName: EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL,
          jobId: 'job-1',
          userId: 'user-1',
          correlationId: expect.any(String),
        }),
      );
    });

    it('logs an error and throws a sanitised Error when queue.add fails', async () => {
      const logger = makeLogger();
      const { queue } = makeQueue({ failOn: EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL });
      const service = new EmailService(queue, logger);

      await expect(
        service.enqueueVerificationEmail('user@example.com', 't', 'user-1'),
      ).rejects.toThrow('Unable to queue verification email');

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'email_job_enqueue_failed',
          jobName: EMAIL_JOB_NAMES.SEND_VERIFICATION_EMAIL,
        }),
      );
    });
  });

  describe('enqueuePasswordResetEmail', () => {
    it('adds a password reset job with the captured correlation ID', async () => {
      const captured = createCorrelationId();
      await correlationIdStorage.run({ correlationId: captured }, async () => {
        const { queue, calls } = makeQueue();
        const service = new EmailService(queue, makeLogger());
        await service.enqueuePasswordResetEmail('user@example.com', 'reset-token', 'user-1');

        expect(calls).toHaveLength(1);
        expect(calls[0].name).toBe(EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL);
        expect(calls[0].data).toMatchObject({
          email: 'user@example.com',
          token: 'reset-token',
          userId: 'user-1',
          correlationId: captured,
        });
      });
    });

    it('throws a sanitised Error and logs the failure when queue.add fails', async () => {
      const logger = makeLogger();
      const { queue } = makeQueue({ failOn: EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL });
      const service = new EmailService(queue, logger);

      await expect(
        service.enqueuePasswordResetEmail('user@example.com', 't', 'user-1'),
      ).rejects.toThrow('Unable to queue password reset email');

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'email_job_enqueue_failed',
          jobName: EMAIL_JOB_NAMES.SEND_PASSWORD_RESET_EMAIL,
        }),
      );
    });
  });

  describe('enqueuePaymentReceiptEmail', () => {
    it('throws the payment receipt error message when queue.add fails', async () => {
      const logger = makeLogger();
      const { queue } = makeQueue({ failOn: EMAIL_JOB_NAMES.SEND_PAYMENT_RECEIPT_EMAIL });
      const service = new EmailService(queue, logger);

      await expect(
        service.enqueuePaymentReceiptEmail(
          {
            email: 'buyer@example.com',
            userId: 'user-1',
            kind: 'receipt',
            orderId: 'order-1',
            productName: '100 Coins',
            amountMinor: 50_000,
            currency: 'VND',
            coinsDelta: 100,
            occurredAt: '2026-01-01T00:00:00.000Z',
          },
          'payment-receipt-order-1',
        ),
      ).rejects.toThrow('Unable to queue payment receipt email');
    });
  });

  describe('retry policy', () => {
    it('applies tightened removal policy for sensitive auth token jobs and default policy for payment receipts', async () => {
      const { queue } = makeQueue();
      const addSpy = queue.add as unknown as jest.Mock;
      const service = new EmailService(queue, makeLogger());

      await service.enqueueVerificationEmail('a@b.c', 't', 'u-1');
      await service.enqueuePasswordResetEmail('a@b.c', 't', 'u-1');
      await service.enqueuePaymentReceiptEmail(
        {
          email: 'a@b.c',
          userId: 'u-1',
          kind: 'receipt',
          orderId: 'ord-1',
          productName: 'Pack',
          amountMinor: 10_000,
          currency: 'VND',
          coinsDelta: 50,
          occurredAt: '2026-01-01T00:00:00.000Z',
        },
        'payment-receipt-ord-1',
      );

      expect(addSpy.mock.calls[0][2]).toEqual({
        ...DEFAULT_BULLMQ_JOB_OPTIONS,
        removeOnComplete: true,
        removeOnFail: { age: 3_600, count: 500 },
      });
      expect(addSpy.mock.calls[1][2]).toEqual({
        ...DEFAULT_BULLMQ_JOB_OPTIONS,
        removeOnComplete: true,
        removeOnFail: { age: 3_600, count: 500 },
      });
      expect(addSpy.mock.calls[2][2]).toEqual({
        ...DEFAULT_BULLMQ_JOB_OPTIONS,
        jobId: 'payment-receipt-ord-1',
      });
    });
  });

  describe('onModuleDestroy', () => {
    it('closes the underlying queue', async () => {
      const { queue } = makeQueue();
      const service = new EmailService(queue, makeLogger());
      await service.onModuleDestroy();
      expect(queue.close as jest.Mock).toHaveBeenCalled();
    });
  });
});
