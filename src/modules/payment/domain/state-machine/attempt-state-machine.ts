import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import type { PaymentAttemptStatus } from '../types/payment.types';

export const ALLOWED_ATTEMPT_TRANSITIONS: Readonly<
  Record<PaymentAttemptStatus, readonly PaymentAttemptStatus[]>
> = Object.freeze({
  // An attempt stuck in `initiated` (process crash after PayOS created the link
  // but before local finalization) must still be settleable via webhook or orphan
  // recovery when the customer completed payment.
  initiated: ['pending', 'succeeded', 'amount_mismatch', 'failed', 'expired'],
  pending: ['succeeded', 'amount_mismatch', 'cancelled', 'expired', 'failed'],
  // Late bank transfers arriving after local expiry/cancellation must never
  // be silently dropped; they transition to `late_succeeded` or `amount_mismatch`
  // so ops/reconciliation can settle or refund the collected funds.
  expired: ['late_succeeded', 'amount_mismatch'],
  cancelled: ['late_succeeded', 'amount_mismatch'],
  succeeded: [],
  late_succeeded: [],
  failed: [],
  amount_mismatch: [],
});

export const ACTIVE_ATTEMPT_STATUSES: ReadonlySet<PaymentAttemptStatus> =
  new Set<PaymentAttemptStatus>(['initiated', 'pending']);

export const PAID_ATTEMPT_STATUSES: ReadonlySet<PaymentAttemptStatus> =
  new Set<PaymentAttemptStatus>(['succeeded', 'late_succeeded']);

export const canTransitionAttempt = (
  from: PaymentAttemptStatus,
  to: PaymentAttemptStatus,
): boolean => {
  return ALLOWED_ATTEMPT_TRANSITIONS[from].includes(to);
};

export const assertAttemptTransition = (
  from: PaymentAttemptStatus,
  to: PaymentAttemptStatus,
): void => {
  if (!canTransitionAttempt(from, to)) {
    throw new PaymentInvalidStateTransitionError('attempt', from, to);
  }
};
