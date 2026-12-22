import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import {
  ALLOWED_REFUND_TRANSITIONS,
  assertRefundTransition,
  canTransitionRefund,
} from './refund-state-machine';
import type {
  PaymentAttemptStatus,
  PaymentOrderStatus,
  PaymentRefundStatus,
} from '../types/payment.types';
import {
  ALLOWED_ATTEMPT_TRANSITIONS,
  assertAttemptTransition,
  canTransitionAttempt,
} from './attempt-state-machine';
import {
  ALLOWED_ORDER_TRANSITIONS,
  assertOrderTransition,
  canTransitionOrder,
} from './order-state-machine';

const ALL_ATTEMPT_STATUSES = Object.keys(ALLOWED_ATTEMPT_TRANSITIONS) as PaymentAttemptStatus[];
const ALL_ORDER_STATUSES = Object.keys(ALLOWED_ORDER_TRANSITIONS) as PaymentOrderStatus[];

describe('attempt-state-machine', () => {
  it('allows every declared legal transition and rejects every undeclared transition', () => {
    for (const from of ALL_ATTEMPT_STATUSES) {
      const allowed = new Set(ALLOWED_ATTEMPT_TRANSITIONS[from]);
      for (const to of ALL_ATTEMPT_STATUSES) {
        if (allowed.has(to)) {
          expect(canTransitionAttempt(from, to)).toBe(true);
          expect(() => assertAttemptTransition(from, to)).not.toThrow();
        } else {
          expect(canTransitionAttempt(from, to)).toBe(false);
          expect(() => assertAttemptTransition(from, to)).toThrow(
            PaymentInvalidStateTransitionError,
          );
        }
      }
    }
  });

  it('allows expired and cancelled attempts to record late_succeeded or amount_mismatch', () => {
    expect(canTransitionAttempt('expired', 'late_succeeded')).toBe(true);
    expect(canTransitionAttempt('expired', 'amount_mismatch')).toBe(true);
    expect(canTransitionAttempt('cancelled', 'late_succeeded')).toBe(true);
    expect(canTransitionAttempt('cancelled', 'amount_mismatch')).toBe(true);
  });

  it('allows initiated orphan attempts to settle directly to succeeded or amount_mismatch', () => {
    expect(canTransitionAttempt('initiated', 'succeeded')).toBe(true);
    expect(canTransitionAttempt('initiated', 'amount_mismatch')).toBe(true);
  });

  it('keeps succeeded, late_succeeded, failed, and amount_mismatch strictly terminal', () => {
    const terminals: PaymentAttemptStatus[] = [
      'succeeded',
      'late_succeeded',
      'failed',
      'amount_mismatch',
    ];
    for (const from of terminals) {
      for (const to of ALL_ATTEMPT_STATUSES) {
        expect(canTransitionAttempt(from, to)).toBe(false);
      }
    }
  });
});

describe('order-state-machine', () => {
  it('allows every declared legal transition and rejects every undeclared transition', () => {
    for (const from of ALL_ORDER_STATUSES) {
      const allowed = new Set(ALLOWED_ORDER_TRANSITIONS[from]);
      for (const to of ALL_ORDER_STATUSES) {
        if (allowed.has(to)) {
          expect(canTransitionOrder(from, to)).toBe(true);
          expect(() => assertOrderTransition(from, to)).not.toThrow();
        } else {
          expect(canTransitionOrder(from, to)).toBe(false);
          expect(() => assertOrderTransition(from, to)).toThrow(PaymentInvalidStateTransitionError);
        }
      }
    }
  });

  it('prevents fulfilled orders from regressing to expired, cancelled, or pending', () => {
    expect(canTransitionOrder('fulfilled', 'expired')).toBe(false);
    expect(canTransitionOrder('fulfilled', 'cancelled')).toBe(false);
    expect(canTransitionOrder('fulfilled', 'pending')).toBe(false);
  });

  it('routes late transfers on expired/cancelled orders into requires_review', () => {
    expect(canTransitionOrder('expired', 'requires_review')).toBe(true);
    expect(canTransitionOrder('cancelled', 'requires_review')).toBe(true);
  });

  it('keeps refunded and failed strictly terminal', () => {
    for (const to of ALL_ORDER_STATUSES) {
      expect(canTransitionOrder('refunded', to)).toBe(false);
      expect(canTransitionOrder('failed', to)).toBe(false);
    }
  });
});

describe('refund-state-machine', () => {
  const ALL_REFUND_STATUSES = Object.keys(ALLOWED_REFUND_TRANSITIONS) as PaymentRefundStatus[];

  it('permits requested -> processing -> completed/failed/cancelled and forbids transitions out of terminal states', () => {
    expect(canTransitionRefund('requested', 'processing')).toBe(true);
    expect(canTransitionRefund('processing', 'completed')).toBe(true);
    expect(canTransitionRefund('requested', 'completed')).toBe(false);
    expect(() => assertRefundTransition('requested', 'completed')).toThrow(
      PaymentInvalidStateTransitionError,
    );

    for (const terminal of ['completed', 'failed', 'cancelled'] as const) {
      for (const to of ALL_REFUND_STATUSES) {
        expect(canTransitionRefund(terminal, to)).toBe(false);
      }
    }
  });
});
