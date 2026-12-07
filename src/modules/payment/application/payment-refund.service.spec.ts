import type { PinoLogger } from 'nestjs-pino';
import type { AuditLogService } from '@/common/audit/audit-log.service';
import {
  PaymentRefundAmountExceededError,
  PaymentRefundInsufficientCoinsError,
  PaymentRefundSelfNotAllowedError,
} from '../domain/errors/payment-domain.errors';
import type { PaymentRepositoryPort, PaymentTx } from '../domain/ports/payment-repository.port';
import type { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentRefundRow,
} from '../domain/types/payment.types';
import type { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';
import { PAYMENT_OUTBOX_EVENT_TYPES } from '../payment.constants';
import { PaymentRefundService } from './payment-refund.service';

const makeOrder = (overrides: Partial<PaymentOrderRow> = {}): PaymentOrderRow => ({
  orderId: 'ord-1',
  userId: 'user-1',
  productId: 'prod-1',
  orderType: 'coin_pack',
  status: 'fulfilled',
  currency: 'VND',
  amountMinor: 50_000,
  refundedAmountMinor: 0,
  productSnapshot: {
    productId: 'prod-1',
    sku: 'coin_pack_popular_vnd',
    productType: 'coin_pack',
    name: 'Popular Coin Pack',
    description: null,
    currency: 'VND',
    amountMinor: 50_000,
    grantConfig: { coinAmount: 1_500, bonusCoins: 150 },
  },
  idempotencyKey: 'idem-1',
  fulfillmentRef: 'coin-tx-1',
  failureReason: null,
  version: 3,
  paidAt: '2026-12-03T10:02:00.000Z',
  fulfilledAt: '2026-12-03T10:02:01.000Z',
  cancelledAt: null,
  expiredAt: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:02:01.000Z',
  ...overrides,
});

const makeAttempt = (): PaymentAttemptRow => ({
  attemptId: 'att-1',
  orderId: 'ord-1',
  provider: 'payos',
  providerOrderCode: 100001,
  providerPaymentId: 'pl_100001',
  checkoutMode: 'qr_inline',
  checkoutUrl: 'https://pay.payos.vn/web/pl_100001',
  qrPayload: null,
  status: 'succeeded',
  currency: 'VND',
  amountMinor: 50_000,
  paidAmountMinor: 50_000,
  expiresAt: '2026-12-03T10:15:00.000Z',
  providerRawResponse: null,
  version: 3,
  completedAt: '2026-12-03T10:02:00.000Z',
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:02:00.000Z',
});

const makeRefund = (overrides: Partial<PaymentRefundRow> = {}): PaymentRefundRow => ({
  refundId: 'ref-1',
  orderId: 'ord-1',
  attemptId: 'att-1',
  currency: 'VND',
  amountMinor: 50_000,
  refundMethod: 'manual_bank_transfer',
  status: 'processing',
  reason: 'User requested refund',
  externalReference: null,
  coinClawbackTxId: 'clawback-tx-1',
  clawbackCoins: 1_650,
  unrecoveredCoins: 0,
  initiatedByUserId: 'admin-1',
  completedByUserId: null,
  metadata: {},
  createdAt: '2026-12-03T11:00:00.000Z',
  updatedAt: '2026-12-03T11:00:00.000Z',
  completedAt: null,
  ...overrides,
});

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('PaymentRefundService', () => {
  it('refuses an admin refunding their own order (ADR-0033) and records an audit event', async () => {
    const order = makeOrder({ userId: 'admin-1' });
    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
    } as unknown as PaymentRepositoryPort;
    const auditLog = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      metrics,
      auditLog,
      makeLogger(),
    );

    await expect(
      service.initiateRefund({
        orderId: 'ord-1',
        amountMinor: 50_000,
        reason: 'Self refund attempt',
        refundMethod: 'manual_bank_transfer',
        allowPartialClawback: false,
        adminUserId: 'admin-1',
      }),
    ).rejects.toThrow(PaymentRefundSelfNotAllowedError);

    expect(metrics.recordRefund).toHaveBeenCalledWith('refused_self');
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'payment_refund_self_refused' }),
    );
  });

  it('initiates a full refund, claws back coins atomically, and attaches clawback tx id', async () => {
    const order = makeOrder();
    const fakeTx = {
      execute: jest.fn().mockResolvedValue({ rows: [{ balance: 2_000 }] }),
    } as unknown as PaymentTx;
    const insertedRefund = makeRefund({ coinClawbackTxId: null });

    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
      findLatestAttemptForOrder: jest.fn().mockResolvedValue(makeAttempt()),
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      getRefundAggregatesInTx: jest
        .fn()
        .mockResolvedValue({ committedRefundMinor: 0, clawedBackCoins: 0 }),
      insertRefundInTx: jest.fn().mockResolvedValue(insertedRefund),
      attachRefundClawbackTxInTx: jest.fn().mockResolvedValue(undefined),
    } as unknown as PaymentRepositoryPort;

    const clawbackInTx = jest
      .fn()
      .mockResolvedValue({ clawbackTxId: 'clawback-tx-1', clawbackCoins: 1_650 });
    const registry = {
      getHandler: jest.fn().mockReturnValue({ clawbackInTx }),
    } as unknown as PaymentFulfillmentRegistry;

    const auditLog = {
      record: jest.fn(),
      recordWithExecutor: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;

    const service = new PaymentRefundService(repo, registry, metrics, auditLog, makeLogger());

    const refund = await service.initiateRefund({
      orderId: 'ord-1',
      amountMinor: 50_000,
      reason: 'Customer requested refund',
      refundMethod: 'manual_bank_transfer',
      allowPartialClawback: false,
      adminUserId: 'admin-1',
    });

    expect(refund.coinClawbackTxId).toBe('clawback-tx-1');
    expect(clawbackInTx).toHaveBeenCalledTimes(1);
    expect(repo.attachRefundClawbackTxInTx).toHaveBeenCalledWith(fakeTx, 'ref-1', 'clawback-tx-1');
    expect(metrics.recordRefund).toHaveBeenCalledWith('initiated');
  });

  it('rejects over-refunds and insufficient-balance clawbacks without override', async () => {
    const order = makeOrder();
    const fakeTx = {
      execute: jest.fn().mockResolvedValue({ rows: [{ balance: 200 }] }),
    } as unknown as PaymentTx;

    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
      findLatestAttemptForOrder: jest.fn().mockResolvedValue(makeAttempt()),
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      getRefundAggregatesInTx: jest
        .fn()
        .mockResolvedValue({ committedRefundMinor: 0, clawedBackCoins: 0 }),
    } as unknown as PaymentRepositoryPort;

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      { recordRefund: jest.fn() } as unknown as PaymentMetricsService,
      { record: jest.fn(), recordWithExecutor: jest.fn() } as unknown as AuditLogService,
      makeLogger(),
    );

    await expect(
      service.initiateRefund({
        orderId: 'ord-1',
        amountMinor: 60_000,
        reason: 'Too large',
        refundMethod: 'manual_bank_transfer',
        allowPartialClawback: false,
        adminUserId: 'admin-1',
      }),
    ).rejects.toThrow(PaymentRefundAmountExceededError);

    await expect(
      service.initiateRefund({
        orderId: 'ord-1',
        amountMinor: 50_000,
        reason: 'Spent coins',
        refundMethod: 'manual_bank_transfer',
        allowPartialClawback: false,
        adminUserId: 'admin-1',
      }),
    ).rejects.toThrow(PaymentRefundInsufficientCoinsError);
  });

  it('completes a processing refund, transitions order to refunded, and emits outbox receipt', async () => {
    const order = makeOrder();
    const refund = makeRefund({ status: 'processing' });
    const fakeTx = {} as PaymentTx;

    const repo = {
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      findRefundByIdInTx: jest.fn().mockResolvedValue(refund),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      updateRefundInTx: jest.fn().mockResolvedValue({
        ...refund,
        status: 'completed',
        externalReference: 'VCB-12345',
      }),
      updateOrderStatusInTx: jest.fn().mockResolvedValue({
        ...order,
        status: 'refunded',
        refundedAmountMinor: 50_000,
      }),
      enqueueOutboxEventInTx: jest.fn().mockResolvedValue(undefined),
    } as unknown as PaymentRepositoryPort;

    const auditLog = {
      recordWithExecutor: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      metrics,
      auditLog,
      makeLogger(),
    );

    const res = await service.completeRefund({
      refundId: 'ref-1',
      externalReference: 'VCB-12345',
      adminUserId: 'admin-1',
    });

    expect(res.refund.status).toBe('completed');
    expect(res.order.status).toBe('refunded');
    expect(repo.enqueueOutboxEventInTx).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({ eventType: PAYMENT_OUTBOX_EVENT_TYPES.REFUND_COMPLETED }),
    );
    expect(metrics.recordRefund).toHaveBeenCalledWith('completed');
  });

  it('blocks admin from retrying fulfillment on their own order and records audit entry', async () => {
    const order = makeOrder({ userId: 'admin-1', status: 'requires_review' });
    const fakeTx = {} as PaymentTx;
    const repo = {
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
    } as unknown as PaymentRepositoryPort;
    const auditLog = {
      record: jest.fn().mockResolvedValue(undefined),
      recordWithExecutor: jest.fn(),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      metrics,
      auditLog,
      makeLogger(),
    );

    await expect(
      service.retryFulfillment({ orderId: 'ord-1', adminUserId: 'admin-1' }),
    ).rejects.toThrow(PaymentRefundSelfNotAllowedError);
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'payment.fulfillment.self_refused' }),
    );
  });

  it('cancels a processing refund and restores clawed-back coins via REFUND reason', async () => {
    const order = makeOrder();
    const refund = makeRefund({ status: 'processing', clawbackCoins: 1_650 });
    const fakeTx = {} as PaymentTx;
    const repo = {
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      findRefundByIdInTx: jest.fn().mockResolvedValue(refund),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      updateRefundInTx: jest.fn().mockResolvedValue({ ...refund, status: 'cancelled' }),
    } as unknown as PaymentRepositoryPort;
    const coinRepo = {
      applyDeltaInTx: jest.fn().mockResolvedValue({
        wallet: { userId: order.userId, balance: 1_650, createdAt: '', updatedAt: '' },
        appliedDelta: 1_650,
        transactionId: 'restore-tx-1',
        createdAt: '',
      }),
    };
    const auditLog = {
      recordWithExecutor: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      metrics,
      auditLog,
      makeLogger(),
      coinRepo as never,
    );

    const cancelled = await service.cancelRefund({
      refundId: 'ref-1',
      reason: 'Bank transfer failed',
      adminUserId: 'admin-1',
    });

    expect(cancelled.status).toBe('cancelled');
    expect(coinRepo.applyDeltaInTx).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({
        userId: order.userId,
        delta: 1_650,
        reason: 'REFUND',
        idempotencyKey: 'payment:refund_cancel:ref-1',
      }),
    );
  });
});
