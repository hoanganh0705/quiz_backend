import type { PinoLogger } from 'nestjs-pino';
import type { PaymentConfig } from '@/core/config';
import {
  PaymentCheckoutInProgressError,
  PaymentGatewayUnavailableError,
  PaymentsDisabledError,
  PaymentWalletCapExceededError,
} from '../domain/errors/payment-domain.errors';
import type { PaymentGatewayPort } from '../domain/ports/payment-gateway.port';
import type { PaymentRepositoryPort } from '../domain/ports/payment-repository.port';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentProductRow,
} from '../domain/types/payment.types';
import type { PaymentFulfillmentRegistry } from '../infrastructure/fulfillment/payment-fulfillment.registry';
import { PaymentCheckoutService } from './payment-checkout.service';

const makeConfig = (overrides: Partial<PaymentConfig> = {}): PaymentConfig => ({
  enabled: true,
  adapter: 'fake',
  payos: {
    clientId: '',
    apiKey: '',
    checksumKey: '0123456789abcdef0123456789abcdef',
    apiBaseUrl: 'https://api-merchant.payos.vn',
  },
  returnBaseUrl: 'http://localhost:3000/payments',
  checkoutTtlSeconds: 900,
  maxPendingPerUser: 3,
  verifyPullbackThresholdVnd: 500_000,
  expiryCronOverride: '*/1 * * * *',
  reconcileCronOverride: '*/10 * * * *',
  ...overrides,
});

const makeProduct = (): PaymentProductRow => ({
  productId: 'prod-1',
  sku: 'coin_pack_popular_vnd',
  productType: 'coin_pack',
  name: 'Popular Coin Pack',
  description: '1500 + 150 bonus',
  currency: 'VND',
  amountMinor: 50_000,
  grantConfig: { coinAmount: 1_500, bonusCoins: 150 },
  isActive: true,
  sortOrder: 20,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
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
  provider: 'fake',
  providerOrderCode: 100001,
  providerPaymentId: null,
  checkoutMode: 'qr_inline',
  checkoutUrl: null,
  qrPayload: null,
  status: 'initiated',
  currency: 'VND',
  amountMinor: 50_000,
  paidAmountMinor: null,
  expiresAt: '2026-12-03T10:15:00.000Z',
  providerRawResponse: null,
  version: 1,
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

describe('PaymentCheckoutService', () => {
  it('executes two-phase reservation, gateway creation, and attempt finalization', async () => {
    const order = makeOrder();
    const initiatedAttempt = makeAttempt({ status: 'initiated' });
    const pendingAttempt = makeAttempt({
      status: 'pending',
      version: 2,
      checkoutUrl: 'https://pay.test/100001',
    });

    const repo = {
      findProductBySku: jest.fn().mockResolvedValue(makeProduct()),
      reserveCheckoutOrder: jest
        .fn()
        .mockResolvedValue({ kind: 'created', order, attempt: initiatedAttempt }),
      finalizeAttemptCheckout: jest.fn().mockResolvedValue(pendingAttempt),
    } as unknown as PaymentRepositoryPort;

    const gateway = {
      provider: 'fake',
      createCheckout: jest.fn().mockResolvedValue({
        provider: 'fake',
        providerPaymentId: 'fake_link_100001',
        checkoutMode: 'qr_inline',
        checkoutUrl: 'https://pay.test/100001',
        qrPayload: null,
        expiresAt: pendingAttempt.expiresAt,
        rawResponse: {},
      }),
    } as unknown as PaymentGatewayPort;

    const fulfillmentRegistry = {
      getHandler: jest.fn().mockReturnValue({
        validatePreCheckout: jest.fn().mockResolvedValue(undefined),
      }),
    } as unknown as PaymentFulfillmentRegistry;

    const service = new PaymentCheckoutService(
      repo,
      gateway,
      fulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.createOrder({
      userId: 'user-1',
      productSku: 'coin_pack_popular_vnd',
      idempotencyKey: 'idem-1',
    });

    expect(result.isReplay).toBe(false);
    expect(result.attempt?.status).toBe('pending');
    expect(gateway.createCheckout).toHaveBeenCalledTimes(1);
    expect(repo.finalizeAttemptCheckout).toHaveBeenCalledTimes(1);
  });

  it('returns existing pending order idempotently without calling gateway again', async () => {
    const order = makeOrder();
    const pendingAttempt = makeAttempt({ status: 'pending', version: 2 });

    const repo = {
      findProductBySku: jest.fn().mockResolvedValue(makeProduct()),
      reserveCheckoutOrder: jest
        .fn()
        .mockResolvedValue({ kind: 'idempotent_hit', order, attempt: pendingAttempt }),
    } as unknown as PaymentRepositoryPort;

    const gateway = {
      provider: 'fake',
      createCheckout: jest.fn(),
    } as unknown as PaymentGatewayPort;

    const fulfillmentRegistry = {
      getHandler: jest.fn().mockReturnValue({
        validatePreCheckout: jest.fn().mockResolvedValue(undefined),
      }),
    } as unknown as PaymentFulfillmentRegistry;

    const service = new PaymentCheckoutService(
      repo,
      gateway,
      fulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    const result = await service.createOrder({
      userId: 'user-1',
      productSku: 'coin_pack_popular_vnd',
      idempotencyKey: 'idem-1',
    });

    expect(result.isReplay).toBe(true);
    expect(gateway.createCheckout).not.toHaveBeenCalled();
  });

  it('throws 409 PaymentCheckoutInProgressError if an identical key is still initiated', async () => {
    const repo = {
      findProductBySku: jest.fn().mockResolvedValue(makeProduct()),
      reserveCheckoutOrder: jest.fn().mockResolvedValue({
        kind: 'idempotent_hit',
        order: makeOrder(),
        attempt: makeAttempt({ status: 'initiated' }),
      }),
    } as unknown as PaymentRepositoryPort;

    const service = new PaymentCheckoutService(
      repo,
      { provider: 'fake', createCheckout: jest.fn() } as unknown as PaymentGatewayPort,
      {
        getHandler: jest
          .fn()
          .mockReturnValue({ validatePreCheckout: jest.fn().mockResolvedValue(undefined) }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    await expect(
      service.createOrder({
        userId: 'user-1',
        productSku: 'coin_pack_popular_vnd',
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toThrow(PaymentCheckoutInProgressError);
  });

  it('marks initiated order & attempt failed when gateway throws', async () => {
    const repo = {
      findProductBySku: jest.fn().mockResolvedValue(makeProduct()),
      reserveCheckoutOrder: jest.fn().mockResolvedValue({
        kind: 'created',
        order: makeOrder(),
        attempt: makeAttempt({ status: 'initiated' }),
      }),
      markInitiatedAttemptFailed: jest.fn().mockResolvedValue(undefined),
    } as unknown as PaymentRepositoryPort;

    const gateway = {
      provider: 'fake',
      createCheckout: jest.fn().mockRejectedValue(new PaymentGatewayUnavailableError('payos')),
    } as unknown as PaymentGatewayPort;

    const service = new PaymentCheckoutService(
      repo,
      gateway,
      {
        getHandler: jest
          .fn()
          .mockReturnValue({ validatePreCheckout: jest.fn().mockResolvedValue(undefined) }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    await expect(
      service.createOrder({
        userId: 'user-1',
        productSku: 'coin_pack_popular_vnd',
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toThrow(PaymentGatewayUnavailableError);
    expect(repo.markInitiatedAttemptFailed).toHaveBeenCalledTimes(1);
  });

  it('rejects checkout when payments are disabled or wallet cap would be exceeded', async () => {
    const disabledService = new PaymentCheckoutService(
      {} as PaymentRepositoryPort,
      { provider: 'fake' } as PaymentGatewayPort,
      {} as PaymentFulfillmentRegistry,
      makeConfig({ enabled: false }),
      makeLogger(),
    );

    await expect(
      disabledService.createOrder({
        userId: 'user-1',
        productSku: 'coin_pack_popular_vnd',
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toThrow(PaymentsDisabledError);

    const capService = new PaymentCheckoutService(
      {
        findProductBySku: jest.fn().mockResolvedValue(makeProduct()),
      } as unknown as PaymentRepositoryPort,
      { provider: 'fake' } as PaymentGatewayPort,
      {
        getHandler: jest.fn().mockReturnValue({
          validatePreCheckout: jest
            .fn()
            .mockRejectedValue(new PaymentWalletCapExceededError(999_000, 1_650, 1_000_000)),
        }),
      } as unknown as PaymentFulfillmentRegistry,
      makeConfig(),
      makeLogger(),
    );

    await expect(
      capService.createOrder({
        userId: 'user-1',
        productSku: 'coin_pack_popular_vnd',
        idempotencyKey: 'idem-1',
      }),
    ).rejects.toThrow(PaymentWalletCapExceededError);
  });
});
