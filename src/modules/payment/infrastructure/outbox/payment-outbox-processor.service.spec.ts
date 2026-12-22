import { PaymentOutboxProcessorService } from './payment-outbox-processor.service';
import { PAYMENT_OUTBOX_EVENT_TYPES } from '../../payment.constants';

import type { PinoLogger } from 'nestjs-pino';
import type { DrizzleDB } from '@/core/database/database.module';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';
import type { EmailService } from '@/modules/email/email.service';
import type { NotificationSenderPort } from '@/modules/notification/domain/ports';
import type { PaymentSettlementService } from '../../application/payment-settlement.service';
import type { NormalizedWebhookEvent } from '../../domain/types/payment.types';

const makeLogger = (): PinoLogger =>
  ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) as unknown as PinoLogger;

function makeRow(eventType: string, payload: Record<string, unknown>): BaseOutboxRow {
  return {
    eventId: 'out-1',
    aggregateType: 'payment',
    eventType,
    payload,
    createdAt: '2026-06-01T00:00:00.000Z',
    attemptCount: 0,
    idempotencyKey: null,
    correlationId: 'corr-1',
  };
}

function makeDbWithEmail(email: string | null): DrizzleDB {
  return {
    select: jest.fn(() => ({
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue(email ? [{ email }] : []),
    })),
  } as unknown as DrizzleDB;
}

describe('PaymentOutboxProcessorService (Priority 3 & 4 — Deferred Settlement & Receipts)', () => {
  const buildProcessor = (opts?: { email?: string | null; lockToken?: string | null }) => {
    const db = makeDbWithEmail(opts?.email === undefined ? 'buyer@example.com' : opts.email);
    const cache = {
      acquireAdvisoryLock: jest
        .fn()
        .mockResolvedValue(opts?.lockToken === undefined ? 'lock-tok-1' : opts.lockToken),
      releaseAdvisoryLock: jest.fn().mockResolvedValue(true),
    } as unknown as CacheProvider;
    const circuit = {
      getCircuitState: jest.fn().mockReturnValue('closed'),
    } as unknown as RedisCircuitPort;
    const notificationChannel = {
      send: jest.fn().mockResolvedValue(undefined),
    } as unknown as NotificationSenderPort;
    const emailService = {
      enqueuePaymentReceiptEmail: jest.fn().mockResolvedValue(undefined),
    } as unknown as EmailService;
    const settlementService = {
      settleDeferredEvent: jest.fn().mockResolvedValue(undefined),
    } as unknown as PaymentSettlementService;
    const logger = makeLogger();

    const processor = new PaymentOutboxProcessorService(
      db,
      cache,
      circuit,
      notificationChannel,
      emailService,
      settlementService,
      logger,
    );

    const dispatch = (row: BaseOutboxRow) =>
      (processor as unknown as { dispatch(r: BaseOutboxRow): Promise<void> }).dispatch(row);

    return {
      processor,
      dispatch,
      cache,
      notificationChannel,
      emailService,
      settlementService,
      logger,
    };
  };

  describe('VERIFY_AND_SETTLE deferred pull-back retries', () => {
    it('forwards normalizedEvent to settlementService.settleDeferredEvent', async () => {
      const { dispatch, settlementService } = buildProcessor();
      const normalizedEvent: NormalizedWebhookEvent = {
        provider: 'payos',
        providerEventId: 'evt-1',
        eventType: 'payment.succeeded',
        isProbe: false,
        providerOrderCode: 123456,
        providerPaymentId: 'pay-1',
        amountMinor: 500_000,
        currency: 'VND',
        status: 'PAID',
        occurredAt: '2026-06-01T00:00:00.000Z',
        rawPayload: {},
      };

      await dispatch(makeRow(PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE, { normalizedEvent }));

      expect(settlementService.settleDeferredEvent).toHaveBeenCalledWith(normalizedEvent);
    });

    it('throws when normalizedEvent is missing and propagates transient settlement failures for retry', async () => {
      const { dispatch, settlementService } = buildProcessor();

      await expect(
        dispatch(makeRow(PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE, {})),
      ).rejects.toThrow(/Missing normalizedEvent/);

      (settlementService.settleDeferredEvent as jest.Mock).mockRejectedValueOnce(
        new Error('PayOS upstream timeout'),
      );
      await expect(
        dispatch(
          makeRow(PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE, {
            normalizedEvent: { providerOrderCode: '999' },
          }),
        ),
      ).rejects.toThrow('PayOS upstream timeout');
    });
  });

  describe('ORDER_SETTLED, REFUND_COMPLETED, and action-required notifications', () => {
    it('dispatches payment_succeeded notification and idempotent receipt email on ORDER_SETTLED', async () => {
      const { dispatch, notificationChannel, emailService } = buildProcessor({
        email: 'vip@example.com',
      });

      await dispatch(
        makeRow(PAYMENT_OUTBOX_EVENT_TYPES.ORDER_SETTLED, {
          userId: 'user-1',
          orderId: 'ord-42',
          amountMinor: 10_000,
          currency: 'VND',
          productName: 'VIP Pass — 1 Month',
          occurredAt: '2026-06-01T00:00:00.000Z',
        }),
      );

      expect(notificationChannel.send).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-1', type: 'payment_succeeded' }),
      );
      expect(emailService.enqueuePaymentReceiptEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'vip@example.com',
          kind: 'receipt',
          orderId: 'ord-42',
          amountMinor: 10_000,
        }),
        'payment-receipt-ord-42',
      );
    });

    it('dispatches payment_refunded notification and idempotent refund email on REFUND_COMPLETED', async () => {
      const { dispatch, notificationChannel, emailService } = buildProcessor({
        email: 'vip@example.com',
      });

      await dispatch(
        makeRow(PAYMENT_OUTBOX_EVENT_TYPES.REFUND_COMPLETED, {
          userId: 'user-1',
          orderId: 'ord-42',
          refundId: 'ref-9',
          amountMinor: 10_000,
          currency: 'VND',
          productName: 'VIP Pass — 1 Month',
          occurredAt: '2026-06-02T00:00:00.000Z',
        }),
      );

      expect(notificationChannel.send).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'user-1', type: 'payment_refunded' }),
      );
      expect(emailService.enqueuePaymentReceiptEmail).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'refund', orderId: 'ord-42' }),
        'payment-refund-ref-9',
      );
    });

    it('notifies user on FULFILLMENT_FAILED / REQUIRES_REVIEW and rejects unsupported eventType', async () => {
      const { dispatch, notificationChannel } = buildProcessor({ email: null });

      await dispatch(
        makeRow(PAYMENT_OUTBOX_EVENT_TYPES.FULFILLMENT_FAILED, {
          userId: 'user-1',
          orderId: 'ord-7',
          reason: 'db_deadlock',
        }),
      );
      expect(notificationChannel.send).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'payment_action_required',
          metadata: expect.objectContaining({ orderId: 'ord-7', status: 'fulfillment_failed' }),
        }),
      );

      await expect(dispatch(makeRow('payment.unknown_event', {}))).rejects.toThrow(
        /Unsupported payment outbox eventType/,
      );
    });
  });

  describe('distributed lock coordination', () => {
    it('skips processing when advisory lock is held and releases lock in finally when acquired', async () => {
      const held = buildProcessor({ lockToken: null });
      const runSpyHeld = jest.spyOn(held.processor as never, 'runProcessPendingEvents' as never);
      await held.processor.processPendingEvents();
      expect(runSpyHeld).not.toHaveBeenCalled();

      const acquired = buildProcessor({ lockToken: 'tok-abc' });
      jest
        .spyOn(acquired.processor as never, 'runProcessPendingEvents' as never)
        .mockResolvedValue({ processed: 1, failed: 0, retried: 0, movedToDlq: 0 } as never);
      await acquired.processor.processPendingEvents();
      expect(acquired.cache.releaseAdvisoryLock).toHaveBeenCalledWith(
        expect.any(String),
        'tok-abc',
      );
    });
  });
});
