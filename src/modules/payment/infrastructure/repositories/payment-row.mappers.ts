import type {
  paymentAttempts,
  paymentOrders,
  paymentProducts,
  paymentRefunds,
  paymentWebhookEvents,
} from '@/core/database/schema';
import type {
  PaymentAttemptRow,
  PaymentOrderRow,
  PaymentProductRow,
  PaymentRefundRow,
  PaymentWebhookEventRow,
  ProductSnapshot,
  QrPaymentDetails,
} from '../../domain/types/payment.types';

export function mapProductRow(row: typeof paymentProducts.$inferSelect): PaymentProductRow {
  return {
    productId: row.productId,
    sku: row.sku,
    productType: row.productType,
    name: row.name,
    description: row.description,
    currency: row.currency.trim(),
    amountMinor: Number(row.amountMinor),
    grantConfig: (row.grantConfig ?? {}) as Record<string, unknown>,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapOrderRow(row: typeof paymentOrders.$inferSelect): PaymentOrderRow {
  return {
    orderId: row.orderId,
    userId: row.userId,
    productId: row.productId,
    orderType: row.orderType,
    status: row.status,
    currency: row.currency.trim(),
    amountMinor: Number(row.amountMinor),
    refundedAmountMinor: Number(row.refundedAmountMinor),
    productSnapshot: row.productSnapshot as ProductSnapshot,
    idempotencyKey: row.idempotencyKey,
    fulfillmentRef: row.fulfillmentRef,
    failureReason: row.failureReason,
    version: row.version,
    paidAt: row.paidAt,
    fulfilledAt: row.fulfilledAt,
    cancelledAt: row.cancelledAt,
    expiredAt: row.expiredAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapAttemptRow(row: typeof paymentAttempts.$inferSelect): PaymentAttemptRow {
  return {
    attemptId: row.attemptId,
    orderId: row.orderId,
    provider: row.provider,
    providerOrderCode: row.providerOrderCode !== null ? Number(row.providerOrderCode) : null,
    providerPaymentId: row.providerPaymentId,
    checkoutMode: row.checkoutMode,
    checkoutUrl: row.checkoutUrl,
    qrPayload: (row.qrPayload as QrPaymentDetails | null) ?? null,
    status: row.status,
    currency: row.currency.trim(),
    amountMinor: Number(row.amountMinor),
    paidAmountMinor: row.paidAmountMinor !== null ? Number(row.paidAmountMinor) : null,
    expiresAt: row.expiresAt,
    providerRawResponse: (row.providerRawResponse as Record<string, unknown> | null) ?? null,
    version: row.version,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function mapRefundRow(row: typeof paymentRefunds.$inferSelect): PaymentRefundRow {
  return {
    refundId: row.refundId,
    orderId: row.orderId,
    attemptId: row.attemptId,
    currency: row.currency.trim(),
    amountMinor: Number(row.amountMinor),
    refundMethod: row.refundMethod,
    status: row.status,
    reason: row.reason,
    externalReference: row.externalReference,
    coinClawbackTxId: row.coinClawbackTxId,
    clawbackCoins: row.clawbackCoins,
    unrecoveredCoins: row.unrecoveredCoins,
    initiatedByUserId: row.initiatedByUserId,
    completedByUserId: row.completedByUserId,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  };
}

export function mapWebhookEventRow(
  row: typeof paymentWebhookEvents.$inferSelect,
): PaymentWebhookEventRow {
  return {
    webhookEventId: row.webhookEventId,
    provider: row.provider,
    providerEventId: row.providerEventId,
    eventType: row.eventType,
    attemptId: row.attemptId,
    signatureValid: row.signatureValid,
    processingStatus: row.processingStatus,
    payload: (row.payload ?? {}) as Record<string, unknown>,
    errorMessage: row.errorMessage,
    correlationId: row.correlationId,
    receivedAt: row.receivedAt,
    processedAt: row.processedAt,
  };
}
