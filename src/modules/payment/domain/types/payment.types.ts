import {
  paymentAttemptStatus,
  paymentCheckoutMode,
  paymentOrderStatus,
  paymentProductType,
  paymentProvider,
  paymentRefundMethod,
  paymentRefundStatus,
  paymentWebhookStatus,
} from '@/core/database/schema/shared/enums';

export const PAYMENT_PROVIDERS = paymentProvider.enumValues;
export const PAYMENT_PRODUCT_TYPES = paymentProductType.enumValues;
export const PAYMENT_CHECKOUT_MODES = paymentCheckoutMode.enumValues;
export const PAYMENT_ORDER_STATUSES = paymentOrderStatus.enumValues;
export const PAYMENT_ATTEMPT_STATUSES = paymentAttemptStatus.enumValues;
export const PAYMENT_REFUND_METHODS = paymentRefundMethod.enumValues;
export const PAYMENT_REFUND_STATUSES = paymentRefundStatus.enumValues;
export const PAYMENT_WEBHOOK_STATUSES = paymentWebhookStatus.enumValues;

export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export type PaymentProductType = (typeof PAYMENT_PRODUCT_TYPES)[number];

export type PaymentCheckoutMode = (typeof PAYMENT_CHECKOUT_MODES)[number];

export type PaymentOrderStatus = (typeof PAYMENT_ORDER_STATUSES)[number];

export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

export type PaymentRefundMethod = (typeof PAYMENT_REFUND_METHODS)[number];

export type PaymentRefundStatus = (typeof PAYMENT_REFUND_STATUSES)[number];

export type PaymentWebhookStatus = (typeof PAYMENT_WEBHOOK_STATUSES)[number];

export type CoinPackGrantConfig = {
  coinAmount: number;
  bonusCoins: number;
};

export type SubscriptionPassGrantConfig = {
  passDays: number;
  planCode: string;
};

export type PaymentGrantConfig = Record<string, unknown>;

export type ProductSnapshot = {
  productId: string;
  sku: string;
  productType: PaymentProductType;
  name: string;
  description: string | null;
  currency: string;
  amountMinor: number;
  grantConfig: PaymentGrantConfig;
};

export type QrPaymentDetails = {
  qrCode: string;
  bin: string;
  accountNumber: string;
  accountName: string;
  amountMinor: number;
  currency: string;
  transferContent: string;
};

export type CheckoutInstruction = {
  provider: PaymentProvider;
  providerPaymentId: string;
  checkoutMode: PaymentCheckoutMode;
  checkoutUrl: string;
  qrPayload: QrPaymentDetails | null;
  expiresAt: string;
  rawResponse: Record<string, unknown>;
};

export type NormalizedProviderStatus =
  'PENDING' | 'PAID' | 'CANCELLED' | 'EXPIRED' | 'FAILED' | 'UNKNOWN';

export type ProviderPaymentStatusResult = {
  provider: PaymentProvider;
  providerOrderCode: number | null;
  providerPaymentId: string | null;
  status: NormalizedProviderStatus;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  paidAt: string | null;
  rawResponse: Record<string, unknown>;
};

export type NormalizedWebhookEvent = {
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  isProbe: boolean;
  providerOrderCode: number | null;
  providerPaymentId: string | null;
  status: NormalizedProviderStatus;
  amountMinor: number;
  currency: string;
  occurredAt: string | null;
  rawPayload: Record<string, unknown>;
};

export type PaymentProductRow = {
  productId: string;
  sku: string;
  productType: PaymentProductType;
  name: string;
  description: string | null;
  currency: string;
  amountMinor: number;
  grantConfig: PaymentGrantConfig;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

export type PaymentOrderRow = {
  orderId: string;
  userId: string;
  productId: string;
  orderType: PaymentProductType;
  status: PaymentOrderStatus;
  currency: string;
  amountMinor: number;
  refundedAmountMinor: number;
  productSnapshot: ProductSnapshot;
  idempotencyKey: string;
  fulfillmentRef: string | null;
  failureReason: string | null;
  version: number;
  paidAt: string | null;
  fulfilledAt: string | null;
  cancelledAt: string | null;
  expiredAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PaymentAttemptRow = {
  attemptId: string;
  orderId: string;
  provider: PaymentProvider;
  providerOrderCode: number | null;
  providerPaymentId: string | null;
  checkoutMode: PaymentCheckoutMode;
  checkoutUrl: string | null;
  qrPayload: QrPaymentDetails | null;
  status: PaymentAttemptStatus;
  currency: string;
  amountMinor: number;
  paidAmountMinor: number | null;
  expiresAt: string;
  providerRawResponse: Record<string, unknown> | null;
  version: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PaymentRefundRow = {
  refundId: string;
  orderId: string;
  attemptId: string;
  currency: string;
  amountMinor: number;
  refundMethod: PaymentRefundMethod;
  status: PaymentRefundStatus;
  reason: string;
  externalReference: string | null;
  coinClawbackTxId: string | null;
  clawbackCoins: number;
  unrecoveredCoins: number;
  initiatedByUserId: string;
  completedByUserId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type PaymentWebhookEventRow = {
  webhookEventId: string;
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  attemptId: string | null;
  signatureValid: boolean;
  processingStatus: PaymentWebhookStatus;
  payload: Record<string, unknown>;
  errorMessage: string | null;
  correlationId: string | null;
  receivedAt: string;
  processedAt: string | null;
};
