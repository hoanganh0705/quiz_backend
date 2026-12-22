import { BadRequestException } from '@nestjs/common';

import type { PaymentProductType } from '../types/payment.types';

export function validateGrantConfigForProductType(
  productType: PaymentProductType,
  grantConfig: Record<string, unknown>,
): void {
  if (productType === 'subscription_pass') {
    const durationDays = Number(grantConfig.durationDays ?? grantConfig.passDays ?? 0);
    if (!Number.isInteger(durationDays) || durationDays <= 0) {
      throw new BadRequestException(
        'subscription_pass grantConfig.durationDays must be a positive integer',
      );
    }
  }
}
