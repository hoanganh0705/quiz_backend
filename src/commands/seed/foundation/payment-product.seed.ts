import { eq } from 'drizzle-orm';

import { paymentProducts } from '@/core/database/schema';

import { assertUniqueBy, recorder } from '../infrastructure';

import type {
  PaymentProductSeed,
  SeedContext,
  SeedDomain,
  SeedSummary,
  SeedTx,
} from '../infrastructure';

const PAYMENT_PRODUCT_SEEDS: readonly PaymentProductSeed[] = [
  {
    sku: 'vip_pass_30d_vnd',
    productType: 'subscription_pass',
    name: 'VIP Pass — 1 Month',
    description:
      '30 days of QuizHub VIP: up to 100-player live rooms, unlimited bookmark collections, full attempt history, Practice Missed Questions, and VIP badge.',
    currency: 'VND',
    amountMinor: 10_000,
    grantConfig: { durationDays: 30 },
    isActive: true,
    sortOrder: 10,
  },
  {
    sku: 'vip_pass_90d_vnd',
    productType: 'subscription_pass',
    name: 'VIP Pass — 3 Months',
    description:
      '90 days of QuizHub VIP (save 17%): up to 100-player live rooms, unlimited bookmark collections, full attempt history, Practice Missed Questions, and VIP badge.',
    currency: 'VND',
    amountMinor: 25_000,
    grantConfig: { durationDays: 90 },
    isActive: true,
    sortOrder: 20,
  },
  {
    sku: 'vip_pass_365d_vnd',
    productType: 'subscription_pass',
    name: 'VIP Pass — 1 Year',
    description:
      '365 days of QuizHub VIP (save 26%): up to 100-player live rooms, unlimited bookmark collections, full attempt history, Practice Missed Questions, and VIP badge.',
    currency: 'VND',
    amountMinor: 89_000,
    grantConfig: { durationDays: 365 },
    isActive: true,
    sortOrder: 30,
  },
  {
    sku: 'vip_pass_canary_vnd',
    productType: 'subscription_pass',
    name: 'VIP Canary Smoke Pass',
    description: 'Internal 1-day VIP canary SKU for live PayOS VietQR verification.',
    currency: 'VND',
    amountMinor: 2_000,
    grantConfig: { durationDays: 1 },
    isActive: false,
    sortOrder: 99,
  },
];

export { PAYMENT_PRODUCT_SEEDS };

export const createPaymentProductsDomain = (): SeedDomain => ({
  domain: 'payment_products',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    assertUniqueBy(PAYMENT_PRODUCT_SEEDS, (seed) => seed.sku, 'payment product sku');

    let inserted = 0;
    let updated = 0;

    for (const seed of PAYMENT_PRODUCT_SEEDS) {
      const [existing] = await tx
        .select({ productId: paymentProducts.productId })
        .from(paymentProducts)
        .where(eq(paymentProducts.sku, seed.sku))
        .limit(1);

      let productId: string;

      if (existing) {
        const [row] = await tx
          .update(paymentProducts)
          .set({
            productType: seed.productType,
            name: seed.name,
            description: seed.description,
            currency: seed.currency,
            amountMinor: seed.amountMinor,
            grantConfig: seed.grantConfig,
            isActive: seed.isActive,
            sortOrder: seed.sortOrder,
            updatedAt: ctx.nowIso,
          })
          .where(eq(paymentProducts.productId, existing.productId))
          .returning({ productId: paymentProducts.productId });
        productId = row.productId;
        updated += 1;
      } else {
        const [row] = await tx
          .insert(paymentProducts)
          .values({
            sku: seed.sku,
            productType: seed.productType,
            name: seed.name,
            description: seed.description,
            currency: seed.currency,
            amountMinor: seed.amountMinor,
            grantConfig: seed.grantConfig,
            isActive: seed.isActive,
            sortOrder: seed.sortOrder,
          })
          .returning({ productId: paymentProducts.productId });
        productId = row.productId;
        inserted += 1;
      }

      recorder.record({
        kind: 'PaymentProducts',
        id: seed.sku,
        fields: {
          sku: seed.sku,
          name: seed.name,
          price: `${seed.amountMinor} ${seed.currency}`,
          active: String(seed.isActive),
          productId,
        },
        details: {
          productId,
          sku: seed.sku,
          productType: seed.productType,
          amountMinor: seed.amountMinor,
          currency: seed.currency,
          grantConfig: seed.grantConfig,
          isActive: seed.isActive,
        },
      });
    }

    return [
      {
        domain: 'payment_products',
        inserted,
        updated,
        skipped: 0,
      },
    ];
  },
});
