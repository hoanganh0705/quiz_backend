import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import type { PaymentRefundStatus } from '../types/payment.types';

export const ALLOWED_REFUND_TRANSITIONS: Readonly<
  Record<PaymentRefundStatus, readonly PaymentRefundStatus[]>
> = Object.freeze({
  requested: ['processing', 'cancelled', 'failed'],
  processing: ['completed', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
});

export const canTransitionRefund = (
  from: PaymentRefundStatus,
  to: PaymentRefundStatus,
): boolean => {
  return ALLOWED_REFUND_TRANSITIONS[from].includes(to);
};

export const assertRefundTransition = (
  from: PaymentRefundStatus,
  to: PaymentRefundStatus,
): void => {
  if (!canTransitionRefund(from, to)) {
    throw new PaymentInvalidStateTransitionError('refund', from, to);
  }
};
