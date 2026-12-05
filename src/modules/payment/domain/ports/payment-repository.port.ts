import type { CoinTx } from '@/modules/coins/domain/ports/coin-repository.port';
import type {
  CheckoutInstruction,
  PaymentAttemptRow,
  PaymentAttemptStatus,
  PaymentCheckoutMode,
  PaymentOrderRow,
  PaymentOrderStatus,
  PaymentProductRow,
  PaymentProductType,
  PaymentProvider,
  PaymentRefundMethod,
  PaymentRefundRow,
  PaymentRefundStatus,
  PaymentWebhookEventRow,
  PaymentWebhookStatus,
  ProductSnapshot,
} from '../types/payment.types';

export const PAYMENT_REPOSITORY_PORT = Symbol('PAYMENT_REPOSITORY_PORT');

export type PaymentTx = CoinTx;

export type ReserveCheckoutOrderParams = {
  userId: string;
  productId: string;
  orderType: PaymentProductType;
  currency: string;
  amountMinor: number;
  productSnapshot: ProductSnapshot;
  idempotencyKey: string;
  provider: PaymentProvider;
  checkoutMode: PaymentCheckoutMode;
  expiresAt: string;
  maxPendingPerUser: number;
};

export type ReserveCheckoutOrderResult =
  | {
      kind: 'created';
      order: PaymentOrderRow;
      attempt: PaymentAttemptRow;
    }
  | {
      kind: 'idempotent_hit';
      order: PaymentOrderRow;
      attempt: PaymentAttemptRow | null;
    };

export type InsertWebhookEventParams = {
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  attemptId?: string | null;
  signatureValid: boolean;
  processingStatus: PaymentWebhookStatus;
  payload: Record<string, unknown>;
  errorMessage?: string | null;
  correlationId?: string | null;
  processedAt?: string | null;
};

export type EnqueuePaymentOutboxParams = {
  eventType: string;
  payload: Record<string, unknown>;
  idempotencyKey?: string | null;
  correlationId?: string | null;
};

export type CreateRefundRowParams = {
  orderId: string;
  attemptId: string;
  currency: string;
  amountMinor: number;
  refundMethod: PaymentRefundMethod;
  status: PaymentRefundStatus;
  reason: string;
  externalReference?: string | null;
  coinClawbackTxId?: string | null;
  clawbackCoins: number;
  unrecoveredCoins: number;
  initiatedByUserId: string;
  metadata?: Record<string, unknown>;
};

export interface PaymentRepositoryPort {
  runInTransaction<T>(fn: (tx: PaymentTx) => Promise<T>): Promise<T>;

  /**
   * Executes `fn` inside a PostgreSQL SAVEPOINT on an existing transaction.
   * If `fn` throws, rolls back only to the savepoint and rethrows so the
   * outer transaction can still commit durable financial state.
   */
  runInSavepoint<T>(tx: PaymentTx, name: string, fn: () => Promise<T>): Promise<T>;

  // -- Products ---------------------------------------------------------------

  listActiveProducts(filters?: {
    currency?: string;
    productType?: PaymentProductType;
  }): Promise<PaymentProductRow[]>;

  findProductBySku(sku: string): Promise<PaymentProductRow | null>;

  findProductById(productId: string): Promise<PaymentProductRow | null>;

  upsertProduct(params: {
    sku: string;
    productType: PaymentProductType;
    name: string;
    description?: string | null;
    currency: string;
    amountMinor: number;
    grantConfig: Record<string, unknown>;
    isActive: boolean;
    sortOrder: number;
  }): Promise<PaymentProductRow>;

  updateProductById(
    productId: string,
    patch: Partial<{
      name: string;
      description: string | null;
      amountMinor: number;
      grantConfig: Record<string, unknown>;
      isActive: boolean;
      sortOrder: number;
    }>,
  ): Promise<PaymentProductRow | null>;

  // -- Checkout Two-Phase Reservation -----------------------------------------

  reserveCheckoutOrder(params: ReserveCheckoutOrderParams): Promise<ReserveCheckoutOrderResult>;

  finalizeAttemptCheckout(params: {
    attemptId: string;
    expectedVersion: number;
    instruction: CheckoutInstruction;
  }): Promise<PaymentAttemptRow>;

  markInitiatedAttemptFailed(params: {
    orderId: string;
    orderVersion: number;
    attemptId: string;
    attemptVersion: number;
    failureReason: string;
  }): Promise<void>;

  // -- Order & Attempt Queries / Locks ----------------------------------------

  findOrderById(orderId: string): Promise<PaymentOrderRow | null>;

  findOrderByIdForUser(orderId: string, userId: string): Promise<PaymentOrderRow | null>;

  findLatestAttemptForOrder(orderId: string): Promise<PaymentAttemptRow | null>;

  findAttemptByProviderOrderCode(
    provider: PaymentProvider,
    providerOrderCode: number,
  ): Promise<PaymentAttemptRow | null>;

  listOrdersForUser(params: {
    userId: string;
    status?: PaymentOrderStatus;
    cursorCreatedAt: string | null;
    cursorOrderId: string | null;
    limit: number;
  }): Promise<PaymentOrderRow[]>;

  listOrdersForAdmin(params: {
    status?: PaymentOrderStatus;
    userId?: string;
    providerOrderCode?: number;
    cursorCreatedAt: string | null;
    cursorOrderId: string | null;
    limit: number;
  }): Promise<PaymentOrderRow[]>;

  /**
   * Locks `payment_orders` then `payment_attempts` in canonical order
   * (`orders` → `attempts`) using `FOR UPDATE` to prevent deadlocks.
   */
  lockOrderAndAttemptInTx(
    tx: PaymentTx,
    orderId: string,
    attemptId: string,
  ): Promise<{ order: PaymentOrderRow; attempt: PaymentAttemptRow } | null>;

  lockOrderInTx(tx: PaymentTx, orderId: string): Promise<PaymentOrderRow | null>;

  updateAttemptStatusInTx(
    tx: PaymentTx,
    params: {
      attemptId: string;
      expectedStatus: PaymentAttemptStatus;
      expectedVersion: number;
      nextStatus: PaymentAttemptStatus;
      paidAmountMinor?: number | null;
      completedAt?: string | null;
    },
  ): Promise<PaymentAttemptRow | null>;

  updateOrderStatusInTx(
    tx: PaymentTx,
    params: {
      orderId: string;
      expectedStatus: PaymentOrderStatus;
      expectedVersion: number;
      nextStatus: PaymentOrderStatus;
      fulfillmentRef?: string | null;
      failureReason?: string | null;
      refundedAmountMinor?: number;
      paidAt?: string | null;
      fulfilledAt?: string | null;
      cancelledAt?: string | null;
      expiredAt?: string | null;
    },
  ): Promise<PaymentOrderRow | null>;

  // -- Webhook Events & Outbox ------------------------------------------------

  insertWebhookEventIdempotentInTx(
    tx: PaymentTx,
    params: InsertWebhookEventParams,
  ): Promise<{ inserted: boolean; row: PaymentWebhookEventRow | null }>;

  recordInvalidWebhookAudit(params: InsertWebhookEventParams): Promise<void>;

  updateWebhookEventStatusInTx(
    tx: PaymentTx,
    webhookEventId: string,
    status: PaymentWebhookStatus,
    fields?: { attemptId?: string | null; errorMessage?: string | null; processedAt?: string },
  ): Promise<void>;

  enqueueOutboxEventInTx(tx: PaymentTx, params: EnqueuePaymentOutboxParams): Promise<void>;

  // -- Refunds ----------------------------------------------------------------

  getRefundAggregatesInTx(
    tx: PaymentTx,
    orderId: string,
  ): Promise<{ committedRefundMinor: number; clawedBackCoins: number }>;

  insertRefundInTx(tx: PaymentTx, params: CreateRefundRowParams): Promise<PaymentRefundRow>;

  attachRefundClawbackTxInTx(
    tx: PaymentTx,
    refundId: string,
    coinClawbackTxId: string,
  ): Promise<void>;

  findRefundByIdInTx(tx: PaymentTx, refundId: string): Promise<PaymentRefundRow | null>;

  updateRefundInTx(
    tx: PaymentTx,
    params: {
      refundId: string;
      expectedStatus: PaymentRefundStatus;
      nextStatus: PaymentRefundStatus;
      externalReference?: string | null;
      completedByUserId?: string | null;
      completedAt?: string | null;
    },
  ): Promise<PaymentRefundRow | null>;

  // -- Scheduler / Reconciliation Queries -------------------------------------

  findExpiredPendingAttempts(nowIso: string, limit: number): Promise<PaymentAttemptRow[]>;

  findStuckInitiatedAttempts(cutoffIso: string, limit: number): Promise<PaymentAttemptRow[]>;

  findReconciliationCandidates(params: {
    provider: PaymentProvider;
    pendingOlderThanIso: string;
    expiredSinceIso: string;
    limit: number;
  }): Promise<PaymentAttemptRow[]>;

  findFulfilledOrdersMissingCoinLedger(): Promise<Array<{ orderId: string; userId: string }>>;

  findOrdersWithRefundSumDrift(): Promise<
    Array<{ orderId: string; storedRefundedMinor: number; expectedRefundedMinor: number }>
  >;
}
