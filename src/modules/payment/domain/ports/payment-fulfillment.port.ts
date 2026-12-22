import type { PaymentTx } from './payment-repository.port';
import type {
  PaymentOrderRow,
  PaymentProductRow,
  PaymentProductType,
} from '../types/payment.types';

export const PAYMENT_FULFILLMENT_PORT = Symbol('PAYMENT_FULFILLMENT_PORT');

export type FulfillmentResult = {
  fulfillmentRef: string;
  metadata?: Record<string, unknown>;
};

export interface PaymentFulfillmentHandler {
  supports(productType: PaymentProductType): boolean;

  /**
   * Pre-checkout guard (e.g., verify account eligibility before creating an order).
   */
  validatePreCheckout(userId: string, product: PaymentProductRow): Promise<void>;

  /**
   * Executes product grant atomically inside the caller's settlement
   * PostgreSQL transaction (wrapped in a SAVEPOINT).
   */
  fulfillInTx(tx: PaymentTx, order: PaymentOrderRow, now: Date): Promise<FulfillmentResult>;
}
