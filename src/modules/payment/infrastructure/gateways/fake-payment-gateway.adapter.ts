import { Inject, Injectable } from '@nestjs/common';

import { paymentConfig } from '@/core/config';

import { PAYMENT_CONSTANTS } from '../../payment.constants';
import { verifyAndParsePayosWebhook } from './payos-signature.util';

import type { PaymentConfig } from '@/core/config';
import type {
  CancelCheckoutParams,
  CreateCheckoutParams,
  PaymentGatewayPort,
  VerifyWebhookParams,
} from '../../domain/ports/payment-gateway.port';
import type {
  CheckoutInstruction,
  NormalizedProviderStatus,
  NormalizedWebhookEvent,
  ProviderPaymentStatusResult,
} from '../../domain/types/payment.types';

type FakeStoredPayment = {
  providerOrderCode: number;
  providerPaymentId: string;
  amountMinor: number;
  amountPaidMinor: number;
  currency: string;
  status: NormalizedProviderStatus;
  paidAt: string | null;
};

/**
 * Deterministic dev/test payment gateway adapter (mirroring `STORAGE_ADAPTER=fake`).
 * Strictly refused at boot in `NODE_ENV=production` by `validateEnv()`.
 *
 * Uses the exact same PayOS HMAC-SHA256 verification utility so integration and
 * E2E tests exercise the real cryptographic webhook verification pipeline.
 */
@Injectable()
export class FakePaymentGatewayAdapter implements PaymentGatewayPort {
  readonly provider = 'fake' as const;

  private readonly payments = new Map<number, FakeStoredPayment>();

  constructor(
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
  ) {}

  createCheckout(params: CreateCheckoutParams): Promise<CheckoutInstruction> {
    const providerPaymentId = `fake_link_${params.providerOrderCode}`;
    const transferContent =
      params.description.trim().slice(0, PAYMENT_CONSTANTS.PAYOS_MAX_DESCRIPTION_LENGTH) ||
      `${PAYMENT_CONSTANTS.PAYOS_TRANSFER_MEMO_PREFIX} ${params.providerOrderCode}`;

    this.payments.set(params.providerOrderCode, {
      providerOrderCode: params.providerOrderCode,
      providerPaymentId,
      amountMinor: params.amountMinor,
      amountPaidMinor: 0,
      currency: params.currency.toUpperCase(),
      status: 'PENDING',
      paidAt: null,
    });

    const baseReturnUrl = this.config.returnBaseUrl.replace(/\/+$/, '');
    const checkoutUrl = `${baseReturnUrl}/${params.orderId}?fakeCheckout=1&orderCode=${params.providerOrderCode}`;
    const qrCode = `00020101021238570010A000000727012700069704220113QUIZHUBFAKE010208QRIBFTTA53037045405${params.amountMinor}5802VN62160812${transferContent}6304FAKE`;

    return Promise.resolve({
      provider: 'fake',
      providerPaymentId,
      checkoutMode: 'qr_inline',
      checkoutUrl,
      qrPayload: {
        qrCode,
        bin: '970422',
        accountNumber: '0000123456789',
        accountName: 'QUIZHUB DEV SANDBOX',
        amountMinor: params.amountMinor,
        currency: params.currency.toUpperCase(),
        transferContent,
      },
      expiresAt: new Date(params.expiresAtUnixSeconds * 1000).toISOString(),
      rawResponse: {
        mode: 'fake',
        providerOrderCode: params.providerOrderCode,
        providerPaymentId,
      },
    });
  }

  cancelCheckout(params: CancelCheckoutParams): Promise<void> {
    const existing = this.payments.get(params.providerOrderCode);
    if (existing && existing.status === 'PENDING') {
      existing.status = 'CANCELLED';
    }
    return Promise.resolve();
  }

  getPaymentStatus(providerOrderCode: number): Promise<ProviderPaymentStatusResult> {
    const existing = this.payments.get(providerOrderCode);
    if (!existing) {
      return Promise.resolve({
        provider: 'fake',
        providerOrderCode,
        providerPaymentId: null,
        status: 'UNKNOWN',
        amountMinor: 0,
        amountPaidMinor: 0,
        currency: 'VND',
        paidAt: null,
        rawResponse: { mode: 'fake', found: false },
      });
    }

    return Promise.resolve({
      provider: 'fake',
      providerOrderCode: existing.providerOrderCode,
      providerPaymentId: existing.providerPaymentId,
      status: existing.status,
      amountMinor: existing.amountMinor,
      amountPaidMinor: existing.amountPaidMinor,
      currency: existing.currency,
      paidAt: existing.paidAt,
      rawResponse: { mode: 'fake', status: existing.status },
    });
  }

  verifyAndParseWebhook(params: VerifyWebhookParams): NormalizedWebhookEvent {
    return verifyAndParsePayosWebhook('fake', params, this.config.payos.checksumKey);
  }

  /** Test helper to mutate in-memory payment status for reconciliation/pullback tests. */
  setSimulatedStatus(
    providerOrderCode: number,
    status: NormalizedProviderStatus,
    amountPaidMinor?: number,
  ): void {
    const existing = this.payments.get(providerOrderCode);
    if (!existing) return;
    existing.status = status;
    if (amountPaidMinor !== undefined) {
      existing.amountPaidMinor = amountPaidMinor;
    } else if (status === 'PAID') {
      existing.amountPaidMinor = existing.amountMinor;
      existing.paidAt = new Date().toISOString();
    }
  }
}
