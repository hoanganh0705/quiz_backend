import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from '../auth/schema';
import { paymentOrders, paymentRefunds } from '../payment/schema';
import { vipEntitlementStatus } from '../shared/enums';

// =============================================================================
// VIP bounded context — schema
//
// Owns prepaid VIP pass entitlements granted by fulfilled PayOS payment orders
// (or administrative grants) and revoked on refunds.
//
// `users.vip_expires_at` holds the denormalized max active `expires_at` so
// high-traffic reads (profiles, leaderboards, comments, lobbies) resolve VIP
// status in O(1) without joining `vip_entitlements`.
// =============================================================================

export const vipEntitlements = pgTable(
  'vip_entitlements',
  {
    entitlementId: uuid('entitlement_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    userId: uuid('user_id').notNull(),
    paymentOrderId: uuid('payment_order_id'),
    durationDays: integer('duration_days').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true, mode: 'string' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
    status: vipEntitlementStatus('status').default('active').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
    revokedByRefundId: uuid('revoked_by_refund_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('uq_vip_entitlements_payment_order')
      .using('btree', table.paymentOrderId.asc().nullsLast().op('uuid_ops'))
      .where(sql`(payment_order_id IS NOT NULL)`),
    index('idx_vip_entitlements_user_status_expires').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.status.asc().nullsLast(),
      table.expiresAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.userId],
      name: 'vip_entitlements_user_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.paymentOrderId],
      foreignColumns: [paymentOrders.orderId],
      name: 'vip_entitlements_payment_order_id_fkey',
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.revokedByRefundId],
      foreignColumns: [paymentRefunds.refundId],
      name: 'vip_entitlements_revoked_by_refund_id_fkey',
    }).onDelete('set null'),
    check('chk_vip_entitlements_duration_days_positive', sql`${table.durationDays} > 0`),
    check('chk_vip_entitlements_expiry_after_start', sql`${table.expiresAt} > ${table.startsAt}`),
  ],
);
