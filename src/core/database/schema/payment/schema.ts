import {
  pgTable,
  pgSequence,
  index,
  uniqueIndex,
  check,
  uuid,
  text,
  char,
  bigint,
  integer,
  boolean,
  timestamp,
  jsonb,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

import {
  paymentProvider,
  paymentProductType,
  paymentCheckoutMode,
  paymentOrderStatus,
  paymentAttemptStatus,
  paymentRefundMethod,
  paymentRefundStatus,
  paymentWebhookStatus,
} from '../shared/enums';
import { users } from '../auth/schema';
import { coinTransactions } from '../coins/schema';

// =============================================================================
// Sequences
// =============================================================================

/**
 * Monotonic numeric sequence backing PayOS's positive-integer `orderCode`
 * requirement while internal primary keys stay UUIDv7.
 */
export const paymentProviderOrderCodeSeq = pgSequence('payment_provider_order_code_seq', {
  startWith: 100001,
  increment: 1,
});

// =============================================================================
// paymentProducts
// =============================================================================

export const paymentProducts = pgTable(
  'payment_products',
  {
    productId: uuid('product_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    sku: text('sku').notNull(),
    productType: paymentProductType('product_type').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    currency: char('currency', { length: 3 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    grantConfig: jsonb('grant_config').default({}).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_products_sku').using(
      'btree',
      table.sku.asc().nullsLast().op('text_ops'),
    ),
    index('idx_payment_products_active_sort').using(
      'btree',
      table.isActive.asc().nullsLast().op('bool_ops'),
      table.currency.asc().nullsLast().op('bpchar_ops'),
      table.sortOrder.asc().nullsLast().op('int4_ops'),
    ),
    check('payment_products_sku_nonblank', sql`length(btrim(${table.sku})) > 0`),
    check('payment_products_name_nonblank', sql`length(btrim(${table.name})) > 0`),
    check('payment_products_amount_minor_positive', sql`${table.amountMinor} > 0`),
    check('payment_products_currency_upper', sql`${table.currency} = upper(${table.currency})`),
    check(
      'payment_products_grant_config_object',
      sql`jsonb_typeof(${table.grantConfig}) = 'object'::text`,
    ),
  ],
);

// =============================================================================
// paymentOrders
// =============================================================================

export const paymentOrders = pgTable(
  'payment_orders',
  {
    orderId: uuid('order_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    userId: uuid('user_id').notNull(),
    productId: uuid('product_id').notNull(),
    orderType: paymentProductType('order_type').notNull(),
    status: paymentOrderStatus('status').default('pending').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    refundedAmountMinor: bigint('refunded_amount_minor', { mode: 'number' }).default(0).notNull(),
    productSnapshot: jsonb('product_snapshot').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    fulfillmentRef: text('fulfillment_ref'),
    failureReason: text('failure_reason'),
    version: integer('version').default(1).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true, mode: 'string' }),
    fulfilledAt: timestamp('fulfilled_at', { withTimezone: true, mode: 'string' }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true, mode: 'string' }),
    expiredAt: timestamp('expired_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_payment_orders_user_idempotency').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.idempotencyKey.asc().nullsLast().op('text_ops'),
    ),
    index('idx_payment_orders_user_cursor').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
      table.orderId.desc().nullsLast().op('uuid_ops'),
    ),
    index('idx_payment_orders_status_created').using(
      'btree',
      table.status.asc().nullsLast().op('enum_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.userId],
      name: 'payment_orders_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.productId],
      foreignColumns: [paymentProducts.productId],
      name: 'payment_orders_product_id_fkey',
    }).onDelete('restrict'),
    check('payment_orders_amount_minor_positive', sql`${table.amountMinor} > 0`),
    check(
      'payment_orders_refunded_amount_bounds',
      sql`${table.refundedAmountMinor} >= 0 AND ${table.refundedAmountMinor} <= ${table.amountMinor}`,
    ),
    check('payment_orders_version_positive', sql`${table.version} > 0`),
    check('payment_orders_currency_upper', sql`${table.currency} = upper(${table.currency})`),
    check(
      'payment_orders_product_snapshot_object',
      sql`jsonb_typeof(${table.productSnapshot}) = 'object'::text`,
    ),
  ],
);

// =============================================================================
// paymentAttempts
// =============================================================================

export const paymentAttempts = pgTable(
  'payment_attempts',
  {
    attemptId: uuid('attempt_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    orderId: uuid('order_id').notNull(),
    provider: paymentProvider('provider').notNull(),
    providerOrderCode: bigint('provider_order_code', { mode: 'number' }),
    providerPaymentId: text('provider_payment_id'),
    checkoutMode: paymentCheckoutMode('checkout_mode').notNull(),
    checkoutUrl: text('checkout_url'),
    qrPayload: jsonb('qr_payload'),
    status: paymentAttemptStatus('status').default('initiated').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    paidAmountMinor: bigint('paid_amount_minor', { mode: 'number' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    providerRawResponse: jsonb('provider_raw_response'),
    version: integer('version').default(1).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_payment_attempts_order_created').using(
      'btree',
      table.orderId.asc().nullsLast().op('uuid_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    uniqueIndex('uq_payment_attempts_provider_order_code')
      .using(
        'btree',
        table.provider.asc().nullsLast().op('enum_ops'),
        table.providerOrderCode.asc().nullsLast().op('int8_ops'),
      )
      .where(sql`provider_order_code IS NOT NULL`),
    uniqueIndex('uq_payment_attempts_provider_payment_id')
      .using(
        'btree',
        table.provider.asc().nullsLast().op('enum_ops'),
        table.providerPaymentId.asc().nullsLast().op('text_ops'),
      )
      .where(sql`provider_payment_id IS NOT NULL`),
    uniqueIndex('uq_payment_attempts_one_active_per_order')
      .using('btree', table.orderId.asc().nullsLast().op('uuid_ops'))
      .where(sql`status IN ('initiated', 'pending')`),
    uniqueIndex('uq_payment_attempts_one_succeeded_per_order')
      .using('btree', table.orderId.asc().nullsLast().op('uuid_ops'))
      .where(sql`status IN ('succeeded', 'late_succeeded')`),
    index('idx_payment_attempts_active_expires')
      .using(
        'btree',
        table.status.asc().nullsLast().op('enum_ops'),
        table.expiresAt.asc().nullsLast().op('timestamptz_ops'),
      )
      .where(sql`status IN ('initiated', 'pending')`),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [paymentOrders.orderId],
      name: 'payment_attempts_order_id_fkey',
    }).onDelete('restrict'),
    check('payment_attempts_amount_minor_positive', sql`${table.amountMinor} > 0`),
    check(
      'payment_attempts_paid_amount_nonneg',
      sql`${table.paidAmountMinor} IS NULL OR ${table.paidAmountMinor} >= 0`,
    ),
    check('payment_attempts_version_positive', sql`${table.version} > 0`),
    check('payment_attempts_currency_upper', sql`${table.currency} = upper(${table.currency})`),
    check(
      'payment_attempts_qr_payload_object',
      sql`${table.qrPayload} IS NULL OR jsonb_typeof(${table.qrPayload}) = 'object'::text`,
    ),
  ],
);

// =============================================================================
// paymentRefunds
// =============================================================================

export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    refundId: uuid('refund_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    orderId: uuid('order_id').notNull(),
    attemptId: uuid('attempt_id').notNull(),
    currency: char('currency', { length: 3 }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    refundMethod: paymentRefundMethod('refund_method').notNull(),
    status: paymentRefundStatus('status').default('requested').notNull(),
    reason: text('reason').notNull(),
    externalReference: text('external_reference'),
    coinClawbackTxId: uuid('coin_clawback_tx_id'),
    clawbackCoins: integer('clawback_coins').default(0).notNull(),
    unrecoveredCoins: integer('unrecovered_coins').default(0).notNull(),
    initiatedByUserId: uuid('initiated_by_user_id').notNull(),
    completedByUserId: uuid('completed_by_user_id'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    index('idx_payment_refunds_order_created').using(
      'btree',
      table.orderId.asc().nullsLast().op('uuid_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    index('idx_payment_refunds_status_created').using(
      'btree',
      table.status.asc().nullsLast().op('enum_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    uniqueIndex('uq_payment_refunds_coin_clawback_tx')
      .using('btree', table.coinClawbackTxId.asc().nullsLast().op('uuid_ops'))
      .where(sql`coin_clawback_tx_id IS NOT NULL`),
    foreignKey({
      columns: [table.orderId],
      foreignColumns: [paymentOrders.orderId],
      name: 'payment_refunds_order_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.attemptId],
      foreignColumns: [paymentAttempts.attemptId],
      name: 'payment_refunds_attempt_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.coinClawbackTxId],
      foreignColumns: [coinTransactions.transactionId],
      name: 'payment_refunds_coin_clawback_tx_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.initiatedByUserId],
      foreignColumns: [users.userId],
      name: 'payment_refunds_initiated_by_user_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.completedByUserId],
      foreignColumns: [users.userId],
      name: 'payment_refunds_completed_by_user_id_fkey',
    }).onDelete('restrict'),
    check('payment_refunds_amount_minor_positive', sql`${table.amountMinor} > 0`),
    check('payment_refunds_clawback_coins_nonneg', sql`${table.clawbackCoins} >= 0`),
    check('payment_refunds_unrecovered_coins_nonneg', sql`${table.unrecoveredCoins} >= 0`),
    check('payment_refunds_reason_nonblank', sql`length(btrim(${table.reason})) > 0`),
    check('payment_refunds_currency_upper', sql`${table.currency} = upper(${table.currency})`),
    check('payment_refunds_metadata_object', sql`jsonb_typeof(${table.metadata}) = 'object'::text`),
  ],
);

// =============================================================================
// paymentWebhookEvents
// =============================================================================

export const paymentWebhookEvents = pgTable(
  'payment_webhook_events',
  {
    webhookEventId: uuid('webhook_event_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    provider: paymentProvider('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    attemptId: uuid('attempt_id'),
    signatureValid: boolean('signature_valid').notNull(),
    processingStatus: paymentWebhookStatus('processing_status').default('received').notNull(),
    payload: jsonb('payload').notNull(),
    errorMessage: text('error_message'),
    correlationId: text('correlation_id'),
    receivedAt: timestamp('received_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true, mode: 'string' }),
  },
  (table) => [
    uniqueIndex('uq_payment_webhook_events_provider_event_id').using(
      'btree',
      table.provider.asc().nullsLast().op('enum_ops'),
      table.providerEventId.asc().nullsLast().op('text_ops'),
    ),
    index('idx_payment_webhook_events_status_received').using(
      'btree',
      table.processingStatus.asc().nullsLast().op('enum_ops'),
      table.receivedAt.asc().nullsLast().op('timestamptz_ops'),
    ),
    index('idx_payment_webhook_events_attempt_id')
      .using('btree', table.attemptId.asc().nullsLast().op('uuid_ops'))
      .where(sql`attempt_id IS NOT NULL`),
    foreignKey({
      columns: [table.attemptId],
      foreignColumns: [paymentAttempts.attemptId],
      name: 'payment_webhook_events_attempt_id_fkey',
    }).onDelete('set null'),
    check(
      'payment_webhook_events_payload_object',
      sql`jsonb_typeof(${table.payload}) = 'object'::text`,
    ),
  ],
);
