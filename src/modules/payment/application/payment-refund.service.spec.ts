import type { PinoLogger } from 'nestjs-pino';
import type { AuditLogService } from '@/common/audit/audit-log.service';
import {
  PaymentRefundAmountExceededError,
  PaymentRefundSelfNotAllowedError,
} from '../domain/errors/payment-domain.errors';
import type { PaymentRepositoryPort, PaymentTx } from '../domain/ports/payment-repository.port';
import type { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentRefundRow,
} from '../domain/types/payment.types';
import type { EntitlementService } from '@/modules/vip/application/entitlement.service';
import type { VipRepositoryPort } from '@/modules/vip/domain/ports/vip-repository.port';
import type { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';
import { PAYMENT_OUTBOX_EVENT_TYPES } from '../payment.constants';
import { PaymentRefundService } from './payment-refund.service';

const makeOrder = (overrides: Partial<PaymentOrderRow> = {}): PaymentOrderRow => ({
  orderId: 'ord-1',
  userId: 'user-1',
  productId: 'prod-1',
  orderType: 'subscription_pass',
  status: 'fulfilled',
  currency: 'VND',
  amountMinor: 50_000,
  refundedAmountMinor: 0,
  productSnapshot: {
    productId: 'prod-1',
    sku: 'vip_pass_monthly_vnd',
    productType: 'subscription_pass',
    name: 'VIP Monthly Pass',
    description: null,
    currency: 'VND',
    amountMinor: 50_000,
    grantConfig: { passDays: 30, planCode: 'vip_monthly' },
  },
  idempotencyKey: 'idem-1',
  fulfillmentRef: 'vip-grant-1',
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
        adminUserId: 'admin-1',
      }),
    ).rejects.toThrow(PaymentRefundSelfNotAllowedError);

    expect(metrics.recordRefund).toHaveBeenCalledWith('refused_self');
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: 'payment_refund_self_refused' }),
    );
  });

  it('initiates a full refund and records an audit event', async () => {
    const order = makeOrder();
    const fakeTx = {} as PaymentTx;
    const insertedRefund = makeRefund();

    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
      findLatestAttemptForOrder: jest.fn().mockResolvedValue(makeAttempt()),
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      getRefundAggregatesInTx: jest.fn().mockResolvedValue({ committedRefundMinor: 0 }),
      insertRefundInTx: jest.fn().mockResolvedValue(insertedRefund),
    } as unknown as PaymentRepositoryPort;

    const auditLog = {
      record: jest.fn(),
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

    const refund = await service.initiateRefund({
      orderId: 'ord-1',
      amountMinor: 50_000,
      reason: 'Customer requested refund',
      refundMethod: 'manual_bank_transfer',
      adminUserId: 'admin-1',
    });

    expect(refund.status).toBe('processing');
    expect(repo.insertRefundInTx).toHaveBeenCalledTimes(1);
    expect(metrics.recordRefund).toHaveBeenCalledWith('initiated');
  });

  it('rejects over-refunds exceeding remaining order amount', async () => {
    const order = makeOrder();
    const fakeTx = {} as PaymentTx;

    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
      findLatestAttemptForOrder: jest.fn().mockResolvedValue(makeAttempt()),
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      getRefundAggregatesInTx: jest.fn().mockResolvedValue({ committedRefundMinor: 0 }),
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
        adminUserId: 'admin-1',
      }),
    ).rejects.toThrow(PaymentRefundAmountExceededError);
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

  it('cancels a processing refund and records an audit entry', async () => {
    const order = makeOrder();
    const refund = makeRefund({ status: 'processing' });
    const fakeTx = {} as PaymentTx;
    const repo = {
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      findRefundByIdInTx: jest.fn().mockResolvedValue(refund),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      updateRefundInTx: jest.fn().mockResolvedValue({ ...refund, status: 'cancelled' }),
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

    const cancelled = await service.cancelRefund({
      refundId: 'ref-1',
      reason: 'Bank transfer failed',
      adminUserId: 'admin-1',
    });

    expect(cancelled.status).toBe('cancelled');
    expect(auditLog.recordWithExecutor).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({ action: 'payment.refund.cancelled' }),
    );
  });

  it('revokes linked VIP entitlement and invalidates cache when initiating a subscription_pass refund', async () => {
    const order = makeOrder({ orderType: 'subscription_pass', userId: 'user-1' });
    const attempt = makeAttempt();
    const insertedRefund = makeRefund({ refundId: 'ref-vip-1' });
    const fakeTx = {} as PaymentTx;
    const repo = {
      findOrderById: jest.fn().mockResolvedValue(order),
      findLatestAttemptForOrder: jest.fn().mockResolvedValue(attempt),
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      lockOrderInTx: jest.fn().mockResolvedValue(order),
      getRefundAggregatesInTx: jest.fn().mockResolvedValue({ committedRefundMinor: 0 }),
      insertRefundInTx: jest.fn().mockResolvedValue(insertedRefund),
    } as unknown as PaymentRepositoryPort;
    const auditLog = {
      recordWithExecutor: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const metrics = { recordRefund: jest.fn() } as unknown as PaymentMetricsService;
    const vipRepository = {
      revokeByOrderIdInTx: jest.fn().mockResolvedValue({
        revoked: true,
        entitlementId: 'ent-vip-1',
        userId: 'user-1',
        newVipExpiresAt: null,
      }),
    } as unknown as VipRepositoryPort & { revokeByOrderIdInTx: jest.Mock };
    const entitlementService = {
      invalidateUserCache: jest.fn().mockResolvedValue(undefined),
    } as unknown as EntitlementService & { invalidateUserCache: jest.Mock };

    const service = new PaymentRefundService(
      repo,
      {} as PaymentFulfillmentRegistry,
      metrics,
      auditLog,
      makeLogger(),
      vipRepository,
      entitlementService,
    );

    const refund = await service.initiateRefund({
      orderId: order.orderId,
      amountMinor: order.amountMinor,
      reason: 'Customer requested cancellation',
      refundMethod: 'manual_bank_transfer',
      adminUserId: 'admin-1',
    });

    expect(refund.refundId).toBe('ref-vip-1');
    expect(vipRepository.revokeByOrderIdInTx).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({
        paymentOrderId: order.orderId,
        refundId: 'ref-vip-1',
      }),
    );
    expect(entitlementService.invalidateUserCache).toHaveBeenCalledWith('user-1');
  });
});
