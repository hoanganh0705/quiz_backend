import { relations } from 'drizzle-orm/relations';

import { users } from '../auth/schema';
import { paymentOrders, paymentRefunds } from '../payment/schema';
import { vipEntitlements } from './schema';

export const vipEntitlementsRelations = relations(vipEntitlements, ({ one }) => ({
  user: one(users, {
    fields: [vipEntitlements.userId],
    references: [users.userId],
  }),
  paymentOrder: one(paymentOrders, {
    fields: [vipEntitlements.paymentOrderId],
    references: [paymentOrders.orderId],
  }),
  revokedByRefund: one(paymentRefunds, {
    fields: [vipEntitlements.revokedByRefundId],
    references: [paymentRefunds.refundId],
  }),
}));
