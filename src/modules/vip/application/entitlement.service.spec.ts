import { EntitlementService } from './entitlement.service';
import { VipInvalidGrantConfigError } from '../domain/errors/vip-domain.errors';
import {
  VipPassFulfillmentAdapter,
  resolveVipDurationDays,
} from '../infrastructure/fulfillment/vip-pass-fulfillment.adapter';
import { PLAN_LIMITS, VIP_CACHE_KEY_PREFIX, VIP_CACHE_NULL_SENTINEL } from '../vip.constants';

import type { PinoLogger } from 'nestjs-pino';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { PaymentTx } from '@/modules/payment/domain/ports/payment-repository.port';
import type {
  PaymentOrderRow,
  PaymentProductRow,
} from '@/modules/payment/domain/types/payment.types';
import type { VipRepositoryPort } from '../domain/ports/vip-repository.port';
import type { VipEntitlementRow } from '../domain/types/vip.types';

const makeVipRepository = (
  overrides: Partial<VipRepositoryPort> = {},
): VipRepositoryPort & {
  findUserVipExpiry: jest.Mock;
  listUserEntitlements: jest.Mock;
} =>
  ({
    grantInTx: jest.fn(),
    revokeByOrderIdInTx: jest.fn(),
    findUserVipExpiry: jest.fn().mockResolvedValue(null),
    listUserEntitlements: jest.fn().mockResolvedValue([]),
    ...overrides,
  }) as unknown as VipRepositoryPort & {
    findUserVipExpiry: jest.Mock;
    listUserEntitlements: jest.Mock;
  };

const makeCache = (): CacheProvider & {
  get: jest.Mock;
  set: jest.Mock;
  del: jest.Mock;
} =>
  ({
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(true),
  }) as unknown as CacheProvider & {
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
  };

describe('EntitlementService', () => {
  const fixedNow = new Date('2026-06-01T00:00:00.000Z');

  it('returns free tier limits when user has no VIP expiry and caches null sentinel', async () => {
    const repo = makeVipRepository({ findUserVipExpiry: jest.fn().mockResolvedValue(null) });
    const cache = makeCache();
    const service = new EntitlementService(repo, cache);

    const result = await service.getUserEntitlement('user-1', fixedNow);

    expect(result).toEqual({
      tier: 'free',
      isVip: false,
      vipExpiresAt: null,
      daysRemaining: 0,
      limits: PLAN_LIMITS.free,
    });
    expect(cache.set).toHaveBeenCalledWith(
      `${VIP_CACHE_KEY_PREFIX}user-1`,
      VIP_CACHE_NULL_SENTINEL,
      expect.any(Number),
    );
  });

  it('returns active VIP tier limits and computes daysRemaining when expiry is in the future', async () => {
    const expiryIso = '2026-07-01T00:00:00.000Z';
    const repo = makeVipRepository({
      findUserVipExpiry: jest.fn().mockResolvedValue(expiryIso),
    });
    const cache = makeCache();
    const service = new EntitlementService(repo, cache);

    const result = await service.getUserEntitlement('user-2', fixedNow);

    expect(result).toEqual({
      tier: 'vip',
      isVip: true,
      vipExpiresAt: expiryIso,
      daysRemaining: 30,
      limits: PLAN_LIMITS.vip,
    });
    expect(cache.set).toHaveBeenCalledWith(
      `${VIP_CACHE_KEY_PREFIX}user-2`,
      expiryIso,
      expect.any(Number),
    );
  });

  it('treats past VIP expiry as free tier', async () => {
    const pastIso = '2026-05-31T23:59:59.000Z';
    const repo = makeVipRepository({
      findUserVipExpiry: jest.fn().mockResolvedValue(pastIso),
    });
    const service = new EntitlementService(repo);

    const result = await service.getUserEntitlement('user-3', fixedNow);

    expect(result.tier).toBe('free');
    expect(result.isVip).toBe(false);
    expect(result.vipExpiresAt).toBeNull();
    expect(result.daysRemaining).toBe(0);
    expect(result.limits).toEqual(PLAN_LIMITS.free);
  });

  it('serves cached expiry without querying repository and fails open on Redis error', async () => {
    const expiryIso = '2026-06-11T00:00:00.000Z';
    const repo = makeVipRepository();
    const cache = makeCache();
    cache.get.mockResolvedValueOnce(expiryIso);
    const service = new EntitlementService(repo, cache);

    const cached = await service.getUserEntitlement('user-4', fixedNow);
    expect(cached.isVip).toBe(true);
    expect(cached.daysRemaining).toBe(10);
    expect(repo.findUserVipExpiry).not.toHaveBeenCalled();

    cache.get.mockRejectedValueOnce(new Error('Redis down'));
    repo.findUserVipExpiry.mockResolvedValueOnce(expiryIso);
    const fallback = await service.getUserEntitlement('user-5', fixedNow);
    expect(fallback.isVip).toBe(true);
    expect(repo.findUserVipExpiry).toHaveBeenCalledWith('user-5');
  });

  it('returns entitlement details alongside recent grants and supports cache invalidation', async () => {
    const expiryIso = '2026-07-01T00:00:00.000Z';
    const grant: VipEntitlementRow = {
      entitlementId: 'ent-1',
      userId: 'user-6',
      paymentOrderId: 'ord-1',
      durationDays: 30,
      startsAt: '2026-06-01T00:00:00.000Z',
      expiresAt: expiryIso,
      status: 'active',
      revokedAt: null,
      revokedByRefundId: null,
      createdAt: '2026-06-01T00:00:00.000Z',
    };
    const repo = makeVipRepository({
      findUserVipExpiry: jest.fn().mockResolvedValue(expiryIso),
      listUserEntitlements: jest.fn().mockResolvedValue([grant]),
    });
    const cache = makeCache();
    const service = new EntitlementService(repo, cache);

    const details = await service.getMyVipDetails('user-6', fixedNow);
    expect(details.isVip).toBe(true);
    expect(details.grants).toEqual([grant]);

    await service.invalidateUserCache('user-6');
    expect(cache.del).toHaveBeenCalledWith(`${VIP_CACHE_KEY_PREFIX}user-6`);
  });
});

describe('VipPassFulfillmentAdapter', () => {
  const makeLogger = (): PinoLogger =>
    ({
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    }) as unknown as PinoLogger;

  const makeProduct = (
    grantConfig: Record<string, unknown> = { durationDays: 30 },
  ): PaymentProductRow => ({
    productId: 'prod-1',
    sku: 'vip_pass_30d_vnd',
    productType: 'subscription_pass',
    name: 'VIP Pass — 1 Month',
    description: '30 days of QuizHub VIP',
    currency: 'VND',
    amountMinor: 10_000,
    grantConfig,
    isActive: true,
    sortOrder: 10,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  });

  const makeOrder = (
    grantConfig: Record<string, unknown> = { durationDays: 30 },
  ): PaymentOrderRow => ({
    orderId: 'ord-1',
    userId: 'user-1',
    productId: 'prod-1',
    orderType: 'subscription_pass',
    status: 'paid',
    currency: 'VND',
    amountMinor: 10_000,
    refundedAmountMinor: 0,
    productSnapshot: {
      productId: 'prod-1',
      sku: 'vip_pass_30d_vnd',
      productType: 'subscription_pass',
      name: 'VIP Pass — 1 Month',
      description: null,
      currency: 'VND',
      amountMinor: 10_000,
      grantConfig,
    },
    idempotencyKey: 'idem-1',
    fulfillmentRef: null,
    failureReason: null,
    version: 2,
    paidAt: '2026-06-01T00:00:00.000Z',
    fulfilledAt: null,
    cancelledAt: null,
    expiredAt: null,
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
  });

  it('supports subscription_pass product type and validates durationDays in pre-checkout', async () => {
    const repo = makeVipRepository();
    const adapter = new VipPassFulfillmentAdapter(repo, makeLogger());

    expect(adapter.supports('subscription_pass')).toBe(true);
    await expect(
      adapter.validatePreCheckout('user-1', makeProduct({ durationDays: 30 })),
    ).resolves.toBeUndefined();
    await expect(
      adapter.validatePreCheckout('user-1', makeProduct({ durationDays: 0 })),
    ).rejects.toThrow(VipInvalidGrantConfigError);
    expect(resolveVipDurationDays({ passDays: 90 })).toBe(90);
  });

  it('grants VIP entitlement inside the settlement transaction and returns entitlementId as fulfillmentRef', async () => {
    const now = new Date('2026-06-01T00:00:00.000Z');
    const granted: VipEntitlementRow = {
      entitlementId: 'ent-123',
      userId: 'user-1',
      paymentOrderId: 'ord-1',
      durationDays: 30,
      startsAt: '2026-06-01T00:00:00.000Z',
      expiresAt: '2026-07-01T00:00:00.000Z',
      status: 'active',
      revokedAt: null,
      revokedByRefundId: null,
      createdAt: '2026-06-01T00:00:00.000Z',
    };
    const repo = makeVipRepository({ grantInTx: jest.fn().mockResolvedValue(granted) });
    const adapter = new VipPassFulfillmentAdapter(repo, makeLogger());
    const tx = {} as PaymentTx;

    const result = await adapter.fulfillInTx(tx, makeOrder({ durationDays: 30 }), now);

    expect(repo.grantInTx).toHaveBeenCalledWith(tx, {
      userId: 'user-1',
      paymentOrderId: 'ord-1',
      durationDays: 30,
      now,
    });
    expect(result).toEqual({
      fulfillmentRef: 'ent-123',
      metadata: {
        entitlementId: 'ent-123',
        durationDays: 30,
        startsAt: granted.startsAt,
        expiresAt: granted.expiresAt,
      },
    });
  });
});
