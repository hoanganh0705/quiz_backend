import type {
  CheckoutInstruction,
  NormalizedWebhookEvent,
  PaymentProvider,
  ProviderPaymentStatusResult,
} from '../types/payment.types';

export const PAYMENT_GATEWAY_PORT = Symbol('PAYMENT_GATEWAY_PORT');

export type CreateCheckoutParams = {
  orderId: string;
  attemptId: string;
  providerOrderCode: number;
  amountMinor: number;
  currency: string;
  description: string;
  returnUrl: string;
  cancelUrl: string;
  expiresAtUnixSeconds: number;
  buyerName?: string;
  buyerEmail?: string;
  items?: Array<{
    name: string;
    quantity: number;
    price: number;
  }>;
};

export type CancelCheckoutParams = {
  providerOrderCode: number;
  providerPaymentId?: string | null;
  reason?: string;
};

export type VerifyWebhookParams = {
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, unknown>;
  rawBody?: Buffer;
};

export interface PaymentGatewayPort {
  readonly provider: PaymentProvider;

  createCheckout(params: CreateCheckoutParams): Promise<CheckoutInstruction>;

  cancelCheckout(params: CancelCheckoutParams): Promise<void>;

  getPaymentStatus(providerOrderCode: number): Promise<ProviderPaymentStatusResult>;

  /**
   * Verifies the cryptographic signature and normalizes the provider payload.
   * Throws `PaymentSignatureInvalidError` if signature verification fails.
   */
  verifyAndParseWebhook(params: VerifyWebhookParams): NormalizedWebhookEvent;
}
