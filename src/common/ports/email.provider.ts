export interface PaymentReceiptEmailPayload {
  email: string;
  userId: string;
  kind: 'receipt' | 'refund';
  orderId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  coinsDelta: number;
  occurredAt: string;
}

export interface EmailProvider {
  enqueueVerificationEmail(email: string, token: string, userId?: string): Promise<void>;
  enqueuePasswordResetEmail(email: string, token: string, userId: string): Promise<void>;
  enqueuePaymentReceiptEmail?(
    payload: PaymentReceiptEmailPayload,
    idempotencyJobId?: string,
  ): Promise<void>;
}

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
