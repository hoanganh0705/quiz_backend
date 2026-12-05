import { relations } from 'drizzle-orm/relations';

import {
  paymentProducts,
  paymentOrders,
  paymentAttempts,
  paymentRefunds,
  paymentWebhookEvents,
} from './schema';
import { users } from '../auth/schema';
import { coinTransactions } from '../coins/schema';

export const paymentProductsRelations = relations(paymentProducts, ({ many }) => ({
  orders: many(paymentOrders),
}));

export const paymentOrdersRelations = relations(paymentOrders, ({ one, many }) => ({
  user: one(users, {
    fields: [paymentOrders.userId],
    references: [users.userId],
  }),
  product: one(paymentProducts, {
    fields: [paymentOrders.productId],
    references: [paymentProducts.productId],
  }),
  attempts: many(paymentAttempts),
  refunds: many(paymentRefunds),
}));

export const paymentAttemptsRelations = relations(paymentAttempts, ({ one, many }) => ({
  order: one(paymentOrders, {
    fields: [paymentAttempts.orderId],
    references: [paymentOrders.orderId],
  }),
  refunds: many(paymentRefunds),
  webhookEvents: many(paymentWebhookEvents),
}));

export const paymentRefundsRelations = relations(paymentRefunds, ({ one }) => ({
  order: one(paymentOrders, {
    fields: [paymentRefunds.orderId],
    references: [paymentOrders.orderId],
  }),
  attempt: one(paymentAttempts, {
    fields: [paymentRefunds.attemptId],
    references: [paymentAttempts.attemptId],
  }),
  coinClawbackTransaction: one(coinTransactions, {
    fields: [paymentRefunds.coinClawbackTxId],
    references: [coinTransactions.transactionId],
  }),
  initiatedByUser: one(users, {
    fields: [paymentRefunds.initiatedByUserId],
    references: [users.userId],
    relationName: 'paymentRefundInitiatedBy',
  }),
  completedByUser: one(users, {
    fields: [paymentRefunds.completedByUserId],
    references: [users.userId],
    relationName: 'paymentRefundCompletedBy',
  }),
}));

export const paymentWebhookEventsRelations = relations(paymentWebhookEvents, ({ one }) => ({
  attempt: one(paymentAttempts, {
    fields: [paymentWebhookEvents.attemptId],
    references: [paymentAttempts.attemptId],
  }),
}));
