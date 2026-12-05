import { Injectable } from '@nestjs/common';
import type { PaymentFulfillmentHandler } from '../../domain/ports/payment-fulfillment.port';
import type { PaymentProductType } from '../../domain/types/payment.types';
import { CoinPackFulfillmentAdapter } from './coin-pack-fulfillment.adapter';

@Injectable()
export class PaymentFulfillmentRegistry {
  private readonly handlers: PaymentFulfillmentHandler[];

  constructor(coinPackHandler: CoinPackFulfillmentAdapter) {
    this.handlers = [coinPackHandler];
  }

  getHandler(productType: PaymentProductType): PaymentFulfillmentHandler {
    const handler = this.handlers.find((candidate) => candidate.supports(productType));
    if (!handler) {
      throw new Error(`No payment fulfillment handler registered for productType='${productType}'`);
    }
    return handler;
  }
}
