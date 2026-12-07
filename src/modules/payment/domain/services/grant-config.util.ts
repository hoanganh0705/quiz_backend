import { BadRequestException } from '@nestjs/common';

import type { PaymentProductType } from '../types/payment.types';

export function resolveTotalCoinsFromGrantConfig(grantConfig: Record<string, unknown>): number {
  const coinAmount = Number(grantConfig.coinAmount ?? 0);
  const bonusCoins = Number(grantConfig.bonusCoins ?? 0);
  const total = coinAmount + bonusCoins;
  if (!Number.isInteger(total) || total <= 0) {
    throw new Error(`Invalid coin_pack grantConfig: expected positive integer coins, got ${total}`);
  }
  return total;
}

export function validateGrantConfigForProductType(
  productType: PaymentProductType,
  grantConfig: Record<string, unknown>,
): void {
  if (productType === 'coin_pack') {
    const coinAmount = Number(grantConfig.coinAmount ?? 0);
    const bonusCoins = Number(grantConfig.bonusCoins ?? 0);
    if (!Number.isInteger(coinAmount) || coinAmount <= 0) {
      throw new BadRequestException('coin_pack grantConfig.coinAmount must be a positive integer');
    }
    if (!Number.isInteger(bonusCoins) || bonusCoins < 0) {
      throw new BadRequestException(
        'coin_pack grantConfig.bonusCoins must be a non-negative integer',
      );
    }
  }
}
