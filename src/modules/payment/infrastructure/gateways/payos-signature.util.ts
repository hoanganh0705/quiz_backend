import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { PaymentSignatureInvalidError } from '../../domain/errors/payment-domain.errors';
import { PAYMENT_CONSTANTS } from '../../payment.constants';

import type { VerifyWebhookParams } from '../../domain/ports/payment-gateway.port';
import type {
  NormalizedProviderStatus,
  NormalizedWebhookEvent,
  PaymentProvider,
} from '../../domain/types/payment.types';

/**
 * Recursively sorts object keys alphabetically so nested structures serialize
 * deterministically per PayOS's webhook HMAC specification.
 */
function sortObjectDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectDeep);
  }
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortObjectDeep(record[key]);
    }
    return sorted;
  }
  return value;
}

function serializePayosFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === 'null' || value === 'undefined') {
    return '';
  }
  if (Array.isArray(value) || typeof value === 'object') {
    return JSON.stringify(sortObjectDeep(value));
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

/**
 * Serializes a PayOS `data` object into canonical `key=value&...` format sorted
 * alphabetically by key (official PayOS v2 webhook & payment-request format).
 */
export function serializePayosData(data: Record<string, unknown>): string {
  return Object.keys(data)
    .sort()
    .map((key) => `${key}=${serializePayosFieldValue(data[key])}`)
    .join('&');
}

/**
 * Computes the PayOS HMAC-SHA256 hex signature over a `data` object.
 */
export function signPayosData(data: Record<string, unknown>, checksumKey: string): string {
  const canonical = serializePayosData(data);
  return createHmac('sha256', checksumKey).update(canonical, 'utf8').digest('hex');
}

/**
 * Computes the PayOS v2 create-payment-request signature over the required 5
 * fields (`amount`, `cancelUrl`, `description`, `orderCode`, `returnUrl`).
 */
export function signPayosCreateRequest(
  params: {
    amount: number;
    cancelUrl: string;
    description: string;
    orderCode: number;
    returnUrl: string;
  },
  checksumKey: string,
): string {
  return signPayosData(
    {
      amount: params.amount,
      cancelUrl: params.cancelUrl,
      description: params.description,
      orderCode: params.orderCode,
      returnUrl: params.returnUrl,
    },
    checksumKey,
  );
}

/**
 * Constant-time verification of a PayOS HMAC-SHA256 webhook signature.
 */
export function verifyPayosWebhookSignature(
  data: Record<string, unknown>,
  providedSignature: unknown,
  checksumKey: string,
): boolean {
  if (
    typeof providedSignature !== 'string' ||
    providedSignature.trim().length === 0 ||
    checksumKey.length === 0
  ) {
    return false;
  }

  const normalizedProvided = providedSignature.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalizedProvided)) {
    return false;
  }

  const expectedHex = signPayosData(data, checksumKey).toLowerCase();
  const providedBuf = Buffer.from(normalizedProvided, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Shared PayOS-format webhook verification & normalization used by both
 * `PayosGatewayAdapter` and `FakePaymentGatewayAdapter`.
 */
export function verifyAndParsePayosWebhook(
  provider: Extract<PaymentProvider, 'payos' | 'fake'>,
  params: VerifyWebhookParams,
  checksumKey: string,
): NormalizedWebhookEvent {
  const body = params.body;
  const rawData = body.data;
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    throw new PaymentSignatureInvalidError(provider);
  }

  const data = rawData as Record<string, unknown>;
  const valid = verifyPayosWebhookSignature(data, body.signature, checksumKey);
  if (!valid) {
    throw new PaymentSignatureInvalidError(provider);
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
    ? `${provider}:ref:${reference}`
    : `${provider}:hash:${createHash('sha256')
        .update(`${orderCode}:${amountMinor}:${transactionDateTime ?? ''}:${bodyCode}`)
        .digest('hex')}`;

  return {
    provider,
    providerEventId,
    eventType: isProbe
      ? `${provider}.webhook.probe`
      : isSuccess
        ? `${provider}.payment.paid`
        : `${provider}.payment.failed`,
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
