import type { CoinTx } from '@/modules/coins/domain/ports/coin-repository.port';
import type {
  PaymentOrderRow,
  PaymentProductRow,
  PaymentProductType,
  PaymentRefundRow,
} from '../types/payment.types';

export const PAYMENT_FULFILLMENT_PORT = Symbol('PAYMENT_FULFILLMENT_PORT');

export type FulfillmentResult = {
  fulfillmentRef: string;
  metadata?: Record<string, unknown>;
};

export type ClawbackResult = {
  clawbackTxId: string | null;
  clawbackCoins: number;
};

export interface PaymentFulfillmentHandler {
  supports(productType: PaymentProductType): boolean;

  /**
   * Pre-checkout guard (e.g., verify user's coin wallet will not exceed the
   * 1,000,000 balance ceiling).
   */
  validatePreCheckout(userId: string, product: PaymentProductRow): Promise<void>;

  /**
   * Executes product grant atomically inside the caller's settlement
   * PostgreSQL transaction (wrapped in a SAVEPOINT).
   */
  fulfillInTx(tx: CoinTx, order: PaymentOrderRow, now: Date): Promise<FulfillmentResult>;

  /**
   * Executes proportional clawback atomically inside the caller's refund
   * transaction.
   */
  clawbackInTx(
    tx: CoinTx,
    params: {
      order: PaymentOrderRow;
      refund: Pick<PaymentRefundRow, 'refundId' | 'clawbackCoins' | 'reason'>;
      adminUserId: string;
      now: Date;
    },
  ): Promise<ClawbackResult>;
}
