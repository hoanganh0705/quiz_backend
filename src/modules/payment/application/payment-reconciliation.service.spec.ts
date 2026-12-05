import type { PinoLogger } from 'nestjs-pino';
import type { AuditLogService } from '@/common/audit/audit-log.service';
import type { PaymentGatewayPort } from '../domain/ports/payment-gateway.port';
import type { PaymentRepositoryPort } from '../domain/ports/payment-repository.port';
import type { PaymentMetricsService } from '../domain/services/payment-metrics.service';
import type { PaymentAttemptRow } from '../domain/types/payment.types';
import type { PaymentSettlementService } from './payment-settlement.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';

const makeAttempt = (overrides: Partial<PaymentAttemptRow> = {}): PaymentAttemptRow => ({
  attemptId: 'att-1',
  orderId: 'ord-1',
  provider: 'payos',
  providerOrderCode: 100001,
  providerPaymentId: 'pl_100001',
  checkoutMode: 'qr_inline',
  checkoutUrl: 'https://pay.payos.vn/web/pl_100001',
  qrPayload: null,
  status: 'pending',
  currency: 'VND',
  amountMinor: 50_000,
  paidAmountMinor: null,
  expiresAt: '2026-12-03T10:15:00.000Z',
  providerRawResponse: null,
  version: 2,
  completedAt: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...overrides,
});

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('PaymentReconciliationService', () => {
  it('auto-heals a missed webhook when PayOS reports PAID during batch reconciliation', async () => {
    const candidate = makeAttempt();
    const repo = {
      findReconciliationCandidates: jest.fn().mockResolvedValue([candidate]),
    } as unknown as PaymentRepositoryPort;

    const gateway = {
      provider: 'payos',
      getPaymentStatus: jest.fn().mockResolvedValue({
        provider: 'payos',
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 50_000,
        amountPaidMinor: 50_000,
        currency: 'VND',
        paidAt: '2026-12-03T10:04:00Z',
        rawResponse: {},
      }),
    } as unknown as PaymentGatewayPort;

    const settlementService = {
      settleFromReconciliation: jest
        .fn()
        .mockResolvedValue({ outcome: 'fulfilled', orderId: 'ord-1', attemptId: 'att-1' }),
    } as unknown as PaymentSettlementService;

    const metrics = {
      recordReconciliationRecovered: jest.fn(),
      setAuditDrift: jest.fn(),
    } as unknown as PaymentMetricsService;

    const service = new PaymentReconciliationService(
      repo,
      gateway,
      settlementService,
      metrics,
      { record: jest.fn() } as unknown as AuditLogService,
      makeLogger(),
    );

    const summary = await service.reconcilePendingBatch();

    expect(summary).toEqual({
      scanned: 1,
      recovered: 1,
      expiredOrCancelled: 0,
      failed: 0,
    });
    expect(settlementService.settleFromReconciliation).toHaveBeenCalledTimes(1);
    expect(metrics.recordReconciliationRecovered).toHaveBeenCalledWith('payos');
  });

  it('records Prometheus drift gauges during daily integrity audit', async () => {
    const repo = {
      findFulfilledOrdersMissingCoinLedger: jest
        .fn()
        .mockResolvedValue([{ orderId: 'ord-99', userId: 'u-9' }]),
      findOrdersWithRefundSumDrift: jest.fn().mockResolvedValue([]),
    } as unknown as PaymentRepositoryPort;

    const metrics = {
      setAuditDrift: jest.fn(),
    } as unknown as PaymentMetricsService;

    const service = new PaymentReconciliationService(
      repo,
      { provider: 'payos' } as PaymentGatewayPort,
      {} as PaymentSettlementService,
      metrics,
      { record: jest.fn() } as unknown as AuditLogService,
      makeLogger(),
    );

    const audit = await service.runDailyIntegrityAudit();
    expect(audit).toEqual({ missingCoinLedgerCount: 1, refundSumDriftCount: 0 });
    expect(metrics.setAuditDrift).toHaveBeenCalledWith('missing_coin_ledger', 1);
    expect(metrics.setAuditDrift).toHaveBeenCalledWith('refund_sum_drift', 0);
  });
});
