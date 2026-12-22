import { Injectable } from '@nestjs/common';

import type { PaymentFulfillmentHandler } from '../../domain/ports/payment-fulfillment.port';
import type { PaymentProductType } from '../../domain/types/payment.types';

@Injectable()
export class PaymentFulfillmentRegistry {
  private readonly handlers: PaymentFulfillmentHandler[] = [];

  register(handler: PaymentFulfillmentHandler): void {
    this.handlers.push(handler);
  }

  getHandler(productType: PaymentProductType): PaymentFulfillmentHandler {
    const handler = this.handlers.find((candidate) => candidate.supports(productType));
    if (!handler) {
      throw new Error(`No payment fulfillment handler registered for productType='${productType}'`);
    }
    return handler;
  }
}
