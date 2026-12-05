import {
  PaymentRefundAmountExceededError,
  PaymentRefundInsufficientCoinsError,
} from '../errors/payment-domain.errors';
import { computeRefundClawback } from './refund-clawback.policy';

describe('computeRefundClawback', () => {
  it('claws back full coins on a full refund when wallet has enough balance', () => {
    const res = computeRefundClawback({
      orderAmountMinor: 50_000,
      alreadyCommittedRefundMinor: 0,
      requestedRefundMinor: 50_000,
      totalGrantedCoins: 1_650,
      alreadyClawedBackCoins: 0,
      currentWalletBalance: 2_000,
      allowPartialClawback: false,
    });

    expect(res).toEqual({
      remainingRefundableMinor: 0,
      targetClawbackCoins: 1_650,
      actualClawbackCoins: 1_650,
      unrecoveredCoins: 0,
      isFullRefundAfterApply: true,
    });
  });

  it('avoids rounding drift across multiple partial refunds summing to 100%', () => {
    const first = computeRefundClawback({
      orderAmountMinor: 30_000,
      alreadyCommittedRefundMinor: 0,
      requestedRefundMinor: 10_000,
      totalGrantedCoins: 100,
      alreadyClawedBackCoins: 0,
      currentWalletBalance: 100,
      allowPartialClawback: false,
    });
    expect(first.actualClawbackCoins).toBe(33);
    expect(first.isFullRefundAfterApply).toBe(false);

    const second = computeRefundClawback({
      orderAmountMinor: 30_000,
      alreadyCommittedRefundMinor: 10_000,
      requestedRefundMinor: 10_000,
      totalGrantedCoins: 100,
      alreadyClawedBackCoins: 33,
      currentWalletBalance: 67,
      allowPartialClawback: false,
    });
    expect(second.actualClawbackCoins).toBe(33);

    const third = computeRefundClawback({
      orderAmountMinor: 30_000,
      alreadyCommittedRefundMinor: 20_000,
      requestedRefundMinor: 10_000,
      totalGrantedCoins: 100,
      alreadyClawedBackCoins: 66,
      currentWalletBalance: 34,
      allowPartialClawback: false,
    });
    expect(third.actualClawbackCoins).toBe(34);
    expect(third.isFullRefundAfterApply).toBe(true);
    expect(first.actualClawbackCoins + second.actualClawbackCoins + third.actualClawbackCoins).toBe(
      100,
    );
  });

  it('rejects refunds exceeding the remaining refundable amount', () => {
    expect(() =>
      computeRefundClawback({
        orderAmountMinor: 50_000,
        alreadyCommittedRefundMinor: 30_000,
        requestedRefundMinor: 25_000,
        totalGrantedCoins: 1_000,
        alreadyClawedBackCoins: 600,
        currentWalletBalance: 1_000,
        allowPartialClawback: false,
      }),
    ).toThrow(PaymentRefundAmountExceededError);
  });

  it('rejects refund when user spent coins and allowPartialClawback is false', () => {
    expect(() =>
      computeRefundClawback({
        orderAmountMinor: 50_000,
        alreadyCommittedRefundMinor: 0,
        requestedRefundMinor: 50_000,
        totalGrantedCoins: 1_000,
        alreadyClawedBackCoins: 0,
        currentWalletBalance: 400,
        allowPartialClawback: false,
      }),
    ).toThrow(PaymentRefundInsufficientCoinsError);
  });

  it('claws back available balance down to 0 and records unrecoveredCoins when allowPartialClawback is true', () => {
    const res = computeRefundClawback({
      orderAmountMinor: 50_000,
      alreadyCommittedRefundMinor: 0,
      requestedRefundMinor: 50_000,
      totalGrantedCoins: 1_000,
      alreadyClawedBackCoins: 0,
      currentWalletBalance: 400,
      allowPartialClawback: true,
    });

    expect(res).toEqual({
      remainingRefundableMinor: 0,
      targetClawbackCoins: 1_000,
      actualClawbackCoins: 400,
      unrecoveredCoins: 600,
      isFullRefundAfterApply: true,
    });
  });
});
