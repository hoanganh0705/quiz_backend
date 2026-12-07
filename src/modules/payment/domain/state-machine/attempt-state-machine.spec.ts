import { PaymentInvalidStateTransitionError } from '../errors/payment-domain.errors';
import type { PaymentAttemptStatus } from '../types/payment.types';
import {
  ALLOWED_ATTEMPT_TRANSITIONS,
  assertAttemptTransition,
  canTransitionAttempt,
} from './attempt-state-machine';

const ALL_STATUSES = Object.keys(ALLOWED_ATTEMPT_TRANSITIONS) as PaymentAttemptStatus[];

describe('attempt-state-machine', () => {
  it('allows every declared legal transition and rejects every undeclared transition', () => {
    for (const from of ALL_STATUSES) {
      const allowed = new Set(ALLOWED_ATTEMPT_TRANSITIONS[from]);
      for (const to of ALL_STATUSES) {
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
      for (const to of ALL_STATUSES) {
        expect(canTransitionAttempt(from, to)).toBe(false);
      }
    }
  });
});
