import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import type { PaymentOrderStatus } from '../types/payment.types';

export const ALLOWED_ORDER_TRANSITIONS: Readonly<
  Record<PaymentOrderStatus, readonly PaymentOrderStatus[]>
> = Object.freeze({
  pending: ['paid', 'cancelled', 'expired', 'failed', 'requires_review'],
  paid: ['fulfilled', 'fulfillment_failed'],
  fulfilled: ['partially_refunded', 'refunded'],
  fulfillment_failed: ['fulfilled', 'refunded'],
  partially_refunded: ['partially_refunded', 'refunded'],
  refunded: [],
  cancelled: ['requires_review'],
  expired: ['requires_review'],
  failed: [],
  requires_review: ['fulfilled', 'partially_refunded', 'refunded'],
});

export const TERMINAL_ORDER_STATUSES: ReadonlySet<PaymentOrderStatus> = new Set<PaymentOrderStatus>(
  ['refunded', 'failed'],
);

export const canTransitionOrder = (from: PaymentOrderStatus, to: PaymentOrderStatus): boolean => {
  return ALLOWED_ORDER_TRANSITIONS[from].includes(to);
};

export const assertOrderTransition = (from: PaymentOrderStatus, to: PaymentOrderStatus): void => {
  if (!canTransitionOrder(from, to)) {
    throw new PaymentInvalidStateTransitionError('order', from, to);
  }
};
