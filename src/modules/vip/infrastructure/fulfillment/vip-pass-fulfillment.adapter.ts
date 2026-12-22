import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { VipInvalidGrantConfigError } from '../../domain/errors/vip-domain.errors';
import { VIP_REPOSITORY_PORT } from '../../domain/ports/vip-repository.port';

import type {
  FulfillmentResult,
  PaymentFulfillmentHandler,
} from '@/modules/payment/domain/ports/payment-fulfillment.port';
import type { PaymentTx } from '@/modules/payment/domain/ports/payment-repository.port';
import type {
  PaymentOrderRow,
  PaymentProductRow,
  PaymentProductType,
} from '@/modules/payment/domain/types/payment.types';
import type { VipRepositoryPort } from '../../domain/ports/vip-repository.port';

export function resolveVipDurationDays(grantConfig: Record<string, unknown>): number {
  const raw = grantConfig.durationDays ?? grantConfig.passDays;
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new VipInvalidGrantConfigError(
      'VIP pass product must configure a positive integer durationDays.',
    );
  }
  return days;
}

@Injectable()
export class VipPassFulfillmentAdapter implements PaymentFulfillmentHandler {
  constructor(
    @Inject(VIP_REPOSITORY_PORT)
    private readonly vipRepository: VipRepositoryPort,
    @InjectPinoLogger(VipPassFulfillmentAdapter.name)
    private readonly logger: PinoLogger,
  ) {}

  supports(productType: PaymentProductType): boolean {
    return productType === 'subscription_pass';
  }

  validatePreCheckout(_userId: string, product: PaymentProductRow): Promise<void> {
    try {
      resolveVipDurationDays(product.grantConfig);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  async fulfillInTx(tx: PaymentTx, order: PaymentOrderRow, now: Date): Promise<FulfillmentResult> {
    const durationDays = resolveVipDurationDays(order.productSnapshot.grantConfig);

    const entitlement = await this.vipRepository.grantInTx(tx, {
      userId: order.userId,
      paymentOrderId: order.orderId,
      durationDays,
      now,
    });

    this.logger.info({
      event: 'vip_pass_fulfilled',
      userId: order.userId,
      orderId: order.orderId,
      entitlementId: entitlement.entitlementId,
      durationDays,
      startsAt: entitlement.startsAt,
      expiresAt: entitlement.expiresAt,
    });

    return {
      fulfillmentRef: entitlement.entitlementId,
      metadata: {
        entitlementId: entitlement.entitlementId,
        durationDays: entitlement.durationDays,
        startsAt: entitlement.startsAt,
        expiresAt: entitlement.expiresAt,
      },
    };
  }
}
