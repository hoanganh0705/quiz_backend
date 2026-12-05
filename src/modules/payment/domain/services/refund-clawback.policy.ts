import {
  PaymentRefundAmountExceededError,
  PaymentRefundInsufficientCoinsError,
} from '../errors/payment-domain.errors';

export type ComputeRefundClawbackInput = {
  orderAmountMinor: number;
  alreadyCommittedRefundMinor: number;
  requestedRefundMinor: number;
  totalGrantedCoins: number;
  alreadyClawedBackCoins: number;
  currentWalletBalance: number;
  allowPartialClawback: boolean;
};

export type ComputeRefundClawbackResult = {
  remainingRefundableMinor: number;
  targetClawbackCoins: number;
  actualClawbackCoins: number;
  unrecoveredCoins: number;
  isFullRefundAfterApply: boolean;
};

/**
 * Pure policy computing proportional coin clawback for full and partial refunds
 * while preserving the non-negative `user_wallets.balance >= 0` invariant.
 */
export function computeRefundClawback(
  input: ComputeRefundClawbackInput,
): ComputeRefundClawbackResult {
  const {
    orderAmountMinor,
    alreadyCommittedRefundMinor,
    requestedRefundMinor,
    totalGrantedCoins,
    alreadyClawedBackCoins,
    currentWalletBalance,
    allowPartialClawback,
  } = input;

  if (!Number.isInteger(requestedRefundMinor) || requestedRefundMinor <= 0) {
    throw new PaymentRefundAmountExceededError(
      requestedRefundMinor,
      Math.max(0, orderAmountMinor - alreadyCommittedRefundMinor),
    );
  }

  const remainingRefundableMinor = orderAmountMinor - alreadyCommittedRefundMinor;
  if (requestedRefundMinor > remainingRefundableMinor) {
    throw new PaymentRefundAmountExceededError(requestedRefundMinor, remainingRefundableMinor);
  }

  const cumulativeRefundMinor = alreadyCommittedRefundMinor + requestedRefundMinor;
  const isFullRefundAfterApply = cumulativeRefundMinor === orderAmountMinor;

  // Compute cumulative target clawback proportionally so repeated partial
  // refunds that sum to 100% never drift due to rounding down.
  const cumulativeTargetCoins = isFullRefundAfterApply
    ? totalGrantedCoins
    : Math.floor((totalGrantedCoins * cumulativeRefundMinor) / orderAmountMinor);

  const targetClawbackCoins = Math.max(0, cumulativeTargetCoins - alreadyClawedBackCoins);

  if (targetClawbackCoins === 0) {
    return {
      remainingRefundableMinor: remainingRefundableMinor - requestedRefundMinor,
      targetClawbackCoins: 0,
      actualClawbackCoins: 0,
      unrecoveredCoins: 0,
      isFullRefundAfterApply,
    };
  }

  if (currentWalletBalance >= targetClawbackCoins) {
    return {
      remainingRefundableMinor: remainingRefundableMinor - requestedRefundMinor,
      targetClawbackCoins,
      actualClawbackCoins: targetClawbackCoins,
      unrecoveredCoins: 0,
      isFullRefundAfterApply,
    };
  }

  if (!allowPartialClawback) {
    throw new PaymentRefundInsufficientCoinsError(currentWalletBalance, targetClawbackCoins);
  }

  const actualClawbackCoins = Math.max(0, currentWalletBalance);
  const unrecoveredCoins = targetClawbackCoins - actualClawbackCoins;

  return {
    remainingRefundableMinor: remainingRefundableMinor - requestedRefundMinor,
    targetClawbackCoins,
    actualClawbackCoins,
    unrecoveredCoins,
    isFullRefundAfterApply,
  };
}
