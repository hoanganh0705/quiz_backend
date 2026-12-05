import { sql } from 'drizzle-orm';
import { db, type SeedTx, type SeedContext, recorder } from '../infrastructure';
import { assertUniqueBy } from '../infrastructure/utils';
import type { SeedDomain, SeedSummary } from '../infrastructure/types';
import { paymentProducts } from '@/core/database/schema';

type PaymentProductSeed = {
  sku: string;
  productType: 'coin_pack' | 'subscription_pass';
  name: string;
  description: string;
  currency: string;
  amountMinor: number;
  grantConfig: Record<string, unknown>;
  isActive: boolean;
  sortOrder: number;
};

const PAYMENT_PRODUCT_SEEDS: readonly PaymentProductSeed[] = [
  {
    sku: 'coin_pack_starter_vnd',
    productType: 'coin_pack',
    name: 'Starter Coin Pack',
    description: '500 QuizHub coins for profile flair, tips, and perks.',
    currency: 'VND',
    amountMinor: 20_000,
    grantConfig: { coinAmount: 500, bonusCoins: 0 },
    isActive: true,
    sortOrder: 10,
  },
  {
    sku: 'coin_pack_popular_vnd',
    productType: 'coin_pack',
    name: 'Popular Coin Pack',
    description: '1,500 QuizHub coins plus 150 bonus coins (+10%).',
    currency: 'VND',
    amountMinor: 50_000,
    grantConfig: { coinAmount: 1_500, bonusCoins: 150 },
    isActive: true,
    sortOrder: 20,
  },
  {
    sku: 'coin_pack_pro_vnd',
    productType: 'coin_pack',
    name: 'Champion Coin Pack',
    description: '5,000 QuizHub coins plus 750 bonus coins (+15%).',
    currency: 'VND',
    amountMinor: 150_000,
    grantConfig: { coinAmount: 5_000, bonusCoins: 750 },
    isActive: true,
    sortOrder: 30,
  },
  {
    sku: 'coin_pack_canary_vnd',
    productType: 'coin_pack',
    name: 'Canary Smoke Pack',
    description: 'Internal 2,000 VND smoke-test coin pack (inactive by default).',
    currency: 'VND',
    amountMinor: 2_000,
    grantConfig: { coinAmount: 50, bonusCoins: 0 },
    isActive: false,
    sortOrder: 999,
  },
];

export { PAYMENT_PRODUCT_SEEDS };

export const createPaymentProductsDomain = (): SeedDomain => ({
  domain: 'payment_products',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary> => {
    assertUniqueBy(PAYMENT_PRODUCT_SEEDS, (seed) => seed.sku, 'payment product sku');

    const touchedRows = await tx
      .insert(paymentProducts)
      .values(
        PAYMENT_PRODUCT_SEEDS.map((seed) => ({
          sku: seed.sku,
          productType: seed.productType,
          name: seed.name,
          description: seed.description,
          currency: seed.currency,
          amountMinor: seed.amountMinor,
          grantConfig: seed.grantConfig,
          isActive: seed.isActive,
          sortOrder: seed.sortOrder,
          updatedAt: ctx.nowIso,
        })),
      )
      .onConflictDoUpdate({
        target: paymentProducts.sku,
        set: {
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          amountMinor: sql`excluded.amount_minor`,
          grantConfig: sql`excluded.grant_config`,
          sortOrder: sql`excluded.sort_order`,
          updatedAt: ctx.nowIso,
        },
        setWhere: sql`true`,
      })
      .returning({
        productId: paymentProducts.productId,
        sku: paymentProducts.sku,
        name: paymentProducts.name,
        currency: paymentProducts.currency,
        amountMinor: paymentProducts.amountMinor,
        isActive: paymentProducts.isActive,
        createdAt: paymentProducts.createdAt,
        updatedAt: paymentProducts.updatedAt,
        inserted: sql<boolean>`xmax = 0`,
      });

    const rowBySku = new Map(touchedRows.map((row) => [row.sku, row]));
    const insertedCount = touchedRows.filter((row) => row.inserted).length;
    const updatedCount = touchedRows.length - insertedCount;

    for (const seed of PAYMENT_PRODUCT_SEEDS) {
      const row = rowBySku.get(seed.sku);
      recorder.record({
        kind: 'PaymentProducts',
        id: seed.sku,
        fields: {
          sku: seed.sku,
          name: seed.name,
          price: `${seed.amountMinor} ${seed.currency}`,
          active: String(row?.isActive ?? seed.isActive),
          productId: row?.productId ?? '',
        },
        details: {
          productId: row?.productId ?? null,
          sku: seed.sku,
          productType: seed.productType,
          amountMinor: seed.amountMinor,
          currency: seed.currency,
          grantConfig: seed.grantConfig,
          isActive: row?.isActive ?? seed.isActive,
          createdAt: row?.createdAt ?? null,
          updatedAt: row?.updatedAt ?? null,
        },
      });
    }

    return {
      domain: 'payment_products',
      inserted: insertedCount,
      updated: updatedCount,
      skipped: 0,
    };
  },
});

export const runPaymentProductsSeed = async (): Promise<SeedSummary> => {
  const ctx: SeedContext = { nowIso: new Date().toISOString() };
  return db.transaction(async (tx) => createPaymentProductsDomain().run(tx, ctx));
};
