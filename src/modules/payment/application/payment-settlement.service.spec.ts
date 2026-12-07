import type { PinoLogger } from 'nestjs-pino';
import type { PaymentConfig } from '@/core/config';
import {
  PaymentGatewayUnavailableError,
  PaymentSignatureInvalidError,
  PaymentWalletCapExceededError,
} from '../domain/errors/payment-domain.errors';
import type { PaymentGatewayPort } from '../domain/ports/payment-gateway.port';
import type { PaymentRepositoryPort, PaymentTx } from '../domain/ports/payment-repository.port';
import type { PaymentAttemptRow, PaymentOrderRow } from '../domain/types/payment.types';
import type { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';
import { PAYMENT_OUTBOX_EVENT_TYPES } from '../payment.constants';
import { PaymentSettlementService } from './payment-settlement.service';

const makeConfig = (overrides: Partial<PaymentConfig> = {}): PaymentConfig => ({
  enabled: true,
  adapter: 'payos',
  payos: {
    clientId: 'client',
    apiKey: 'api-key',
    checksumKey: '0123456789abcdef0123456789abcdef',
    apiBaseUrl: 'https://api-merchant.payos.vn',
  },
  returnBaseUrl: 'https://app.quizhub.test/payments',
  checkoutTtlSeconds: 900,
  maxPendingPerUser: 3,
  verifyPullbackThresholdVnd: 500_000,
  expiryCronOverride: '*/1 * * * *',
  reconcileCronOverride: '*/10 * * * *',
  ...overrides,
});

const makeOrder = (overrides: Partial<PaymentOrderRow> = {}): PaymentOrderRow => ({
  orderId: 'ord-1',
  userId: 'user-1',
  productId: 'prod-1',
  orderType: 'coin_pack',
  status: 'pending',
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
  fulfillmentRef: null,
  failureReason: null,
  version: 1,
  paidAt: null,
  fulfilledAt: null,
  cancelledAt: null,
  expiredAt: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
  ...overrides,
});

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

describe('PaymentSettlementService', () => {
  const buildRepoMock = (order: PaymentOrderRow, attempt: PaymentAttemptRow) => {
    const fakeTx = {} as PaymentTx;
    return {
      runInTransaction: jest.fn((fn: (tx: PaymentTx) => Promise<unknown>) => fn(fakeTx)),
      runInSavepoint: jest.fn((_tx: PaymentTx, _name: string, fn: () => Promise<unknown>) => fn()),
      findAttemptByProviderOrderCode: jest.fn().mockResolvedValue(attempt),
      insertWebhookEventIdempotentInTx: jest.fn().mockResolvedValue({
        inserted: true,
        row: { webhookEventId: 'wh-1' },
      }),
      recordInvalidWebhookAudit: jest.fn().mockResolvedValue(undefined),
      lockOrderAndAttemptInTx: jest.fn().mockResolvedValue({ order, attempt }),
      updateAttemptStatusInTx: jest.fn().mockResolvedValue({ ...attempt, status: 'succeeded' }),
      updateOrderStatusInTx: jest
        .fn()
        .mockImplementation((_tx: PaymentTx, params: { nextStatus: PaymentOrderRow['status'] }) =>
          Promise.resolve({
            ...order,
            status: params.nextStatus,
            version: order.version + 1,
          }),
        ),
      enqueueOutboxEventInTx: jest.fn().mockResolvedValue(undefined),
      updateWebhookEventStatusInTx: jest.fn().mockResolvedValue(undefined),
    };
  };

  it('settles a valid webhook atomically, fulfills coins in savepoint, and emits outbox event', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT123',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 50_000,
        currency: 'VND',
        occurredAt: '2026-12-03T10:02:00Z',
        rawPayload: {},
      }),
      getPaymentStatus: jest.fn(),
    } as unknown as PaymentGatewayPort;

    const fulfillInTx = jest.fn().mockResolvedValue({
      fulfillmentRef: 'coin-tx-1',
      metadata: { coinsCredited: 1_650, newBalance: 1_650 },
    });
    const registry = {
      getHandler: jest.fn().mockReturnValue({ fulfillInTx }),
    } as unknown as PaymentFulfillmentRegistry;

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      registry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });

    expect(result.outcome).toBe('fulfilled');
    expect(gateway.getPaymentStatus).not.toHaveBeenCalled();
    expect(fulfillInTx).toHaveBeenCalledTimes(1);
    expect(repo.enqueueOutboxEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: PAYMENT_OUTBOX_EVENT_TYPES.ORDER_SETTLED }),
    );
  });

  it('deduplicates duplicate webhook deliveries without double-crediting', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);
    repo.insertWebhookEventIdempotentInTx.mockResolvedValue({ inserted: false, row: null });

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT123',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 50_000,
        currency: 'VND',
        occurredAt: null,
        rawPayload: {},
      }),
    } as unknown as PaymentGatewayPort;

    const fulfillInTx = jest.fn();
    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      {
        getHandler: jest.fn().mockReturnValue({ fulfillInTx }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });
    expect(result.outcome).toBe('duplicate');
    expect(fulfillInTx).not.toHaveBeenCalled();
  });

  it('commits paid + fulfillment_failed when coin fulfillment fails inside savepoint (e.g. wallet cap)', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT999',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 50_000,
        currency: 'VND',
        occurredAt: null,
        rawPayload: {},
      }),
    } as unknown as PaymentGatewayPort;

    const fulfillInTx = jest
      .fn()
      .mockRejectedValue(new PaymentWalletCapExceededError(999_500, 1_650, 1_000_000));

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      {
        getHandler: jest.fn().mockReturnValue({ fulfillInTx }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });

    expect(result.outcome).toBe('fulfillment_failed');
    expect(repo.enqueueOutboxEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: PAYMENT_OUTBOX_EVENT_TYPES.FULFILLMENT_FAILED }),
    );
  });

  it('routes amount mismatch and late payments into requires_review without minting coins', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT_SHORT',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 49_000,
        currency: 'VND',
        occurredAt: null,
        rawPayload: {},
      }),
    } as unknown as PaymentGatewayPort;

    const fulfillInTx = jest.fn();
    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      {
        getHandler: jest.fn().mockReturnValue({ fulfillInTx }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });

    expect(result.outcome).toBe('requires_review');
    expect(fulfillInTx).not.toHaveBeenCalled();
    expect(repo.enqueueOutboxEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: PAYMENT_OUTBOX_EVENT_TYPES.REQUIRES_REVIEW }),
    );
  });

  it('performs pull-back verification above threshold and defers via outbox if PayOS status API times out', async () => {
    const order = makeOrder({ amountMinor: 600_000 });
    const attempt = makeAttempt({ amountMinor: 600_000 });
    const repo = buildRepoMock(order, attempt);

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT_BIG',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 600_000,
        currency: 'VND',
        occurredAt: null,
        rawPayload: {},
      }),
      getPaymentStatus: jest.fn().mockRejectedValue(new PaymentGatewayUnavailableError('payos')),
    } as unknown as PaymentGatewayPort;

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      { getHandler: jest.fn() } as unknown as PaymentFulfillmentRegistry,
      makeConfig({ verifyPullbackThresholdVnd: 500_000 }),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });

    expect(result.outcome).toBe('deferred_pullback');
    expect(gateway.getPaymentStatus).toHaveBeenCalledWith(100001);
    expect(repo.enqueueOutboxEventInTx).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ eventType: PAYMENT_OUTBOX_EVENT_TYPES.VERIFY_AND_SETTLE }),
    );
  });

  it('audits invalid signatures and rethrows 401 PaymentSignatureInvalidError', async () => {
    const repo = buildRepoMock(makeOrder(), makeAttempt());
    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockImplementation(() => {
        throw new PaymentSignatureInvalidError('payos');
      }),
    } as unknown as PaymentGatewayPort;

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      { getHandler: jest.fn() } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    await expect(
      service.handleWebhook('payos', { headers: {}, body: { signature: 'bad' } }),
    ).rejects.toThrow(PaymentSignatureInvalidError);
    expect(repo.recordInvalidWebhookAudit).toHaveBeenCalledTimes(1);
  });

  it('continues settling in-flight webhooks even when PAYMENTS_ENABLED kill-switch is false', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);

    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn().mockReturnValue({
        provider: 'payos',
        providerEventId: 'payos:ref:FT_KILLSWITCH',
        eventType: 'payos.payment.paid',
        isProbe: false,
        providerOrderCode: 100001,
        providerPaymentId: 'pl_100001',
        status: 'PAID',
        amountMinor: 50_000,
        currency: 'VND',
        occurredAt: '2026-12-03T10:02:00Z',
        rawPayload: {},
      }),
    } as unknown as PaymentGatewayPort;

    const fulfillInTx = jest.fn().mockResolvedValue({
      fulfillmentRef: 'coin-tx-killswitch',
      summary: { coinsGranted: 1_650, newBalance: 2_000 },
    });

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      {
        getHandler: jest.fn().mockReturnValue({ fulfillInTx }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig({ enabled: false }),
      makeLogger(),
    );

    const result = await service.handleWebhook('payos', { headers: {}, body: {} });
    expect(result.outcome).toBe('fulfilled');
    expect(fulfillInTx).toHaveBeenCalledTimes(1);
  });

  it('rejects webhooks when route :provider does not match active gateway provider', async () => {
    const order = makeOrder();
    const attempt = makeAttempt();
    const repo = buildRepoMock(order, attempt);
    const gateway = {
      provider: 'payos',
      verifyAndParseWebhook: jest.fn(),
    } as unknown as PaymentGatewayPort;

    const service = new PaymentSettlementService(
      repo as unknown as PaymentRepositoryPort,
      gateway,
      { getHandler: jest.fn() } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    await expect(service.handleWebhook('stripe', { headers: {}, body: {} })).rejects.toThrow(
      PaymentSignatureInvalidError,
    );
    expect(gateway.verifyAndParseWebhook).not.toHaveBeenCalled();
  });
});
