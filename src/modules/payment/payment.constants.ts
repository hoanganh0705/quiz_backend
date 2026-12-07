export const PAYMENT_CONSTANTS = Object.freeze({
  DEFAULT_CHECKOUT_TTL_SECONDS: 900,
  DEFAULT_MAX_PENDING_PER_USER: 3,
  DEFAULT_VERIFY_PULLBACK_THRESHOLD_VND: 500_000,
  PAYOS_WEBHOOK_PROBE_ORDER_CODE: 123,
  PAYOS_TRANSFER_MEMO_PREFIX: 'QH',
  PAYOS_MAX_DESCRIPTION_LENGTH: 25,
  PAYOS_CREATE_TIMEOUT_MS: 5_000,
  PAYOS_STATUS_TIMEOUT_MS: 2_000,
  IDEMPOTENCY_KEY_MAX_LENGTH: 200,
  ORPHAN_INITIATED_AGE_MS: 2 * 60 * 1_000,
  RECONCILE_PENDING_MIN_AGE_MS: 2 * 60 * 1_000,
  RECONCILE_EXPIRED_LOOKBACK_MS: 24 * 60 * 60 * 1_000,
  RECONCILE_BATCH_SIZE: 50,
  OUTBOX_AGGREGATE_TYPE: 'payment',
} as const);

export const PAYMENT_CRON_LOCK_KEYS = Object.freeze({
  EXPIRY: 'payment:cron:expiry',
  RECONCILE: 'payment:cron:reconcile',
  AUDIT: 'payment:cron:audit',
  OUTBOX_PROCESSOR: 'payment:outbox:processor:lock',
  OUTBOX_DLQ: 'payment:outbox:dlq:lock',
} as const);

export const PAYMENT_CRON_LOCK_TTL_MS = Object.freeze({
  EXPIRY: 55_000,
  RECONCILE: 5 * 60 * 1_000,
  AUDIT: 5 * 60 * 1_000,
  OUTBOX_PROCESSOR: 25_000,
} as const);

export const PAYMENT_OUTBOX_EVENT_TYPES = Object.freeze({
  ORDER_SETTLED: 'payment.order_settled',
  VERIFY_AND_SETTLE: 'payment.verify_and_settle',
  FULFILLMENT_FAILED: 'payment.fulfillment_failed',
  REQUIRES_REVIEW: 'payment.requires_review',
  REFUND_COMPLETED: 'payment.refund_completed',
} as const);

export type PaymentOutboxEventType =
  (typeof PAYMENT_OUTBOX_EVENT_TYPES)[keyof typeof PAYMENT_OUTBOX_EVENT_TYPES];
