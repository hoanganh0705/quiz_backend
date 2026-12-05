import { createHash } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { paymentConfig, type PaymentConfig } from '@/core/config';
import { PAYMENT_CONSTANTS } from '../../payment.constants';
import {
  PaymentGatewayUnavailableError,
  PaymentSignatureInvalidError,
} from '../../domain/errors/payment-domain.errors';
import { PaymentMetricsService } from '../../domain/services/payment-metrics.service';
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
import { signPayosCreateRequest, verifyPayosWebhookSignature } from './payos-signature.util';

export const PAYOS_FETCH_FN = Symbol('PAYOS_FETCH_FN');
export type FetchLike = typeof fetch;

type PayosEnvelope<T> = {
  code?: string;
  desc?: string;
  data?: T | null;
};

type PayosCreateResponseData = {
  bin: string;
  accountNumber: string;
  accountName: string;
  amount: number;
  description: string;
  orderCode: number;
  currency?: string;
  paymentLinkId: string;
  status: string;
  checkoutUrl: string;
  qrCode: string;
};

type PayosStatusResponseData = {
  id?: string;
  orderCode: number;
  amount: number;
  amountPaid?: number;
  amountRemaining?: number;
  status: string;
  createdAt?: string;
  transactions?: Array<{
    amount?: number;
    transactionDateTime?: string;
    reference?: string;
  }>;
};

@Injectable()
export class PayosGatewayAdapter implements PaymentGatewayPort {
  readonly provider = 'payos' as const;

  private readonly fetchFn: FetchLike;

  constructor(
    @Inject(paymentConfig.KEY)
    private readonly config: PaymentConfig,
    @InjectPinoLogger(PayosGatewayAdapter.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(PAYOS_FETCH_FN)
    fetchFn?: FetchLike,
    @Optional()
    private readonly metrics?: PaymentMetricsService,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async createCheckout(params: CreateCheckoutParams): Promise<CheckoutInstruction> {
    const description = this.formatDescription(params.description, params.providerOrderCode);
    const signature = signPayosCreateRequest(
      {
        amount: params.amountMinor,
        cancelUrl: params.cancelUrl,
        description,
        orderCode: params.providerOrderCode,
        returnUrl: params.returnUrl,
      },
      this.config.payos.checksumKey,
    );

    const requestBody = {
      orderCode: params.providerOrderCode,
      amount: params.amountMinor,
      description,
      items: params.items,
      buyerName: params.buyerName,
      buyerEmail: params.buyerEmail,
      returnUrl: params.returnUrl,
      cancelUrl: params.cancelUrl,
      expiredAt: params.expiresAtUnixSeconds,
      signature,
    };

    const envelope = await this.requestPayos<PayosCreateResponseData>(
      'POST',
      '/v2/payment-requests',
      requestBody,
      PAYMENT_CONSTANTS.PAYOS_CREATE_TIMEOUT_MS,
      'create_checkout',
    );

    const data = envelope.data;
    if (!data || !data.checkoutUrl || !data.qrCode || !data.paymentLinkId) {
      throw new PaymentGatewayUnavailableError(
        'payos',
        envelope.desc ?? 'PayOS returned an incomplete payment-link payload',
      );
    }

    return {
      provider: 'payos',
      providerPaymentId: data.paymentLinkId,
      checkoutMode: 'qr_inline',
      checkoutUrl: data.checkoutUrl,
      qrPayload: {
        qrCode: data.qrCode,
        bin: data.bin,
        accountNumber: data.accountNumber,
        accountName: data.accountName,
        amountMinor: data.amount,
        currency: (data.currency ?? params.currency).toUpperCase(),
        transferContent: data.description,
      },
      expiresAt: new Date(params.expiresAtUnixSeconds * 1000).toISOString(),
      rawResponse: {
        code: envelope.code,
        desc: envelope.desc,
        paymentLinkId: data.paymentLinkId,
        orderCode: data.orderCode,
        status: data.status,
      },
    };
  }

  async cancelCheckout(params: CancelCheckoutParams): Promise<void> {
    await this.requestPayos<unknown>(
      'POST',
      `/v2/payment-requests/${params.providerOrderCode}/cancel`,
      { cancellationReason: params.reason ?? 'Cancelled by user' },
      PAYMENT_CONSTANTS.PAYOS_STATUS_TIMEOUT_MS,
      'cancel_checkout',
    );
  }

  async getPaymentStatus(providerOrderCode: number): Promise<ProviderPaymentStatusResult> {
    const envelope = await this.requestPayos<PayosStatusResponseData>(
      'GET',
      `/v2/payment-requests/${providerOrderCode}`,
      undefined,
      PAYMENT_CONSTANTS.PAYOS_STATUS_TIMEOUT_MS,
      'get_status',
    );

    const data = envelope.data;
    if (!data) {
      throw new PaymentGatewayUnavailableError(
        'payos',
        envelope.desc ?? `Empty status response for orderCode=${providerOrderCode}`,
      );
    }

    const latestTx = data.transactions?.[data.transactions.length - 1];

    return {
      provider: 'payos',
      providerOrderCode: Number(data.orderCode),
      providerPaymentId: data.id ?? null,
      status: this.normalizeStatus(data.status),
      amountMinor: Number(data.amount),
      amountPaidMinor: Number(data.amountPaid ?? 0),
      currency: 'VND',
      paidAt: latestTx?.transactionDateTime ?? null,
      rawResponse: {
        code: envelope.code,
        desc: envelope.desc,
        status: data.status,
        orderCode: data.orderCode,
        amount: data.amount,
        amountPaid: data.amountPaid,
      },
    };
  }

  verifyAndParseWebhook(params: VerifyWebhookParams): NormalizedWebhookEvent {
    const body = params.body;
    const rawData = body.data;
    if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
      throw new PaymentSignatureInvalidError('payos');
    }

    const data = rawData as Record<string, unknown>;
    const valid = verifyPayosWebhookSignature(data, body.signature, this.config.payos.checksumKey);

    if (!valid) {
      throw new PaymentSignatureInvalidError('payos');
    }

    const orderCode = Number(data.orderCode);
    const amountMinor = Number(data.amount ?? 0);
    const currency =
      typeof data.currency === 'string' && data.currency.trim().length === 3
        ? data.currency.trim().toUpperCase()
        : 'VND';
    const paymentLinkId =
      typeof data.paymentLinkId === 'string' && data.paymentLinkId.trim().length > 0
        ? data.paymentLinkId.trim()
        : null;
    const reference =
      typeof data.reference === 'string' && data.reference.trim().length > 0
        ? data.reference.trim()
        : null;
    const transactionDateTime =
      typeof data.transactionDateTime === 'string' && data.transactionDateTime.trim().length > 0
        ? data.transactionDateTime.trim()
        : null;

    const isProbe = orderCode === PAYMENT_CONSTANTS.PAYOS_WEBHOOK_PROBE_ORDER_CODE;
    const isSuccess = body.code === '00' && (body.success === undefined || body.success === true);
    const status: NormalizedProviderStatus = isSuccess ? 'PAID' : 'FAILED';

    const bodyCode = typeof body.code === 'string' ? body.code : '';
    const providerEventId = reference
      ? `payos:ref:${reference}`
      : `payos:hash:${createHash('sha256')
          .update(`${orderCode}:${amountMinor}:${transactionDateTime ?? ''}:${bodyCode}`)
          .digest('hex')}`;

    return {
      provider: 'payos',
      providerEventId,
      eventType: isProbe
        ? 'payos.webhook.probe'
        : isSuccess
          ? 'payos.payment.paid'
          : 'payos.payment.failed',
      isProbe,
      providerOrderCode: Number.isFinite(orderCode) ? orderCode : null,
      providerPaymentId: paymentLinkId,
      status,
      amountMinor: Number.isFinite(amountMinor) ? amountMinor : 0,
      currency,
      occurredAt: transactionDateTime,
      rawPayload: {
        code: body.code,
        desc: body.desc,
        success: body.success,
        data,
      },
    };
  }

  private formatDescription(description: string, orderCode: number): string {
    const trimmed = description.trim();
    const candidate =
      trimmed.length > 0 ? trimmed : `${PAYMENT_CONSTANTS.PAYOS_TRANSFER_MEMO_PREFIX} ${orderCode}`;
    return candidate.slice(0, PAYMENT_CONSTANTS.PAYOS_MAX_DESCRIPTION_LENGTH);
  }

  private normalizeStatus(rawStatus: string | undefined): NormalizedProviderStatus {
    switch ((rawStatus ?? '').trim().toUpperCase()) {
      case 'PAID':
        return 'PAID';
      case 'PENDING':
      case 'PROCESSING':
        return 'PENDING';
      case 'CANCELLED':
        return 'CANCELLED';
      case 'EXPIRED':
        return 'EXPIRED';
      case 'FAILED':
        return 'FAILED';
      default:
        return 'UNKNOWN';
    }
  }

  private async requestPayos<T>(
    method: 'GET' | 'POST',
    path: string,
    body: Record<string, unknown> | undefined,
    timeoutMs: number,
    operation: 'create_checkout' | 'cancel_checkout' | 'get_status',
  ): Promise<PayosEnvelope<T>> {
    const baseUrl = this.config.payos.apiBaseUrl.replace(/\/+$/, '');
    const url = `${baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();
    let outcome: 'ok' | 'error' = 'error';

    try {
      const response = await this.fetchFn(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': this.config.payos.clientId,
          'x-api-key': this.config.payos.apiKey,
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as PayosEnvelope<T> | null;

      if (!response.ok || !payload) {
        this.logger.warn(
          {
            event: 'payos_http_error',
            method,
            path,
            httpStatus: response.status,
            payosCode: payload?.code,
          },
          'PayOS HTTP request failed',
        );
        throw new PaymentGatewayUnavailableError(
          'payos',
          payload?.desc ?? `HTTP ${response.status}`,
        );
      }

      if (payload.code !== '00') {
        this.logger.warn(
          {
            event: 'payos_api_rejected',
            method,
            path,
            payosCode: payload.code,
            payosDesc: payload.desc,
          },
          'PayOS API returned non-success code',
        );
        throw new PaymentGatewayUnavailableError(
          'payos',
          `${payload.code ?? 'UNKNOWN'}: ${payload.desc ?? 'PayOS rejected request'}`,
        );
      }

      outcome = 'ok';
      return payload;
    } catch (error) {
      if (error instanceof PaymentGatewayUnavailableError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        { event: 'payos_network_error', method, path, error: message },
        'PayOS network request failed',
      );
      throw new PaymentGatewayUnavailableError('payos', message);
    } finally {
      clearTimeout(timer);
      this.metrics?.observeGatewayLatency('payos', operation, outcome, Date.now() - startedAt);
    }
  }
}
