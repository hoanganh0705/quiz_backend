import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import type { PaymentOrderStatus } from '../types/payment.types';
import {
  ALLOWED_ORDER_TRANSITIONS,
  assertOrderTransition,
  canTransitionOrder,
} from './order-state-machine';

const ALL_STATUSES = Object.keys(ALLOWED_ORDER_TRANSITIONS) as PaymentOrderStatus[];

describe('order-state-machine', () => {
  it('allows every declared legal transition and rejects every undeclared transition', () => {
    for (const from of ALL_STATUSES) {
      const allowed = new Set(ALLOWED_ORDER_TRANSITIONS[from]);
      for (const to of ALL_STATUSES) {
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
    for (const to of ALL_STATUSES) {
      expect(canTransitionOrder('refunded', to)).toBe(false);
      expect(canTransitionOrder('failed', to)).toBe(false);
    }
  });
});
