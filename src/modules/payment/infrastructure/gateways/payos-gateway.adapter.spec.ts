import type { PinoLogger } from 'nestjs-pino';
import type { PaymentConfig } from '@/core/config';
import {
  PaymentGatewayUnavailableError,
  PaymentSignatureInvalidError,
} from '../../domain/errors/payment-domain.errors';
import { FakePaymentGatewayAdapter } from './fake-payment-gateway.adapter';
import { PayosGatewayAdapter, type FetchLike } from './payos-gateway.adapter';
import {
  serializePayosData,
  signPayosCreateRequest,
  signPayosData,
  verifyPayosWebhookSignature,
} from './payos-signature.util';

const TEST_CHECKSUM_KEY = '0123456789abcdef0123456789abcdef';

const makeConfig = (): PaymentConfig => ({
  enabled: true,
  adapter: 'payos',
  payos: {
    clientId: 'payos-client-id',
    apiKey: 'payos-api-key',
    checksumKey: TEST_CHECKSUM_KEY,
    apiBaseUrl: 'https://api-merchant.payos.vn',
  },
  returnBaseUrl: 'https://app.quizhub.test/payments',
  checkoutTtlSeconds: 900,
  maxPendingPerUser: 3,
  verifyPullbackThresholdVnd: 500_000,
  expiryCronOverride: '*/1 * * * *',
  reconcileCronOverride: '*/10 * * * *',
});

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('PayosGatewayAdapter', () => {
  it('creates a VietQR checkout link and enforces the 25-char description limit', async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = [];
    const fetchMock: FetchLike = jest.fn((url, init) => {
      const urlStr = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
      captured.push({ url: urlStr, init });
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            code: '00',
            desc: 'success',
            data: {
              bin: '970422',
              accountNumber: '0123456789',
              accountName: 'QUIZHUB JSC',
              amount: 50000,
              description: 'QH 100001 VERY LONG MEMO ',
              orderCode: 100001,
              currency: 'VND',
              paymentLinkId: 'pl_100001',
              status: 'PENDING',
              checkoutUrl: 'https://pay.payos.vn/web/pl_100001',
              qrCode: '000201010212...',
            },
          }),
      } as unknown as Response);
    });

    const adapter = new PayosGatewayAdapter(makeConfig(), makeLogger(), fetchMock);
    const expiresAtUnixSeconds = Math.floor(Date.now() / 1000) + 900;

    const instruction = await adapter.createCheckout({
      orderId: 'ord_1',
      attemptId: 'att_1',
      providerOrderCode: 100001,
      amountMinor: 50000,
      currency: 'VND',
      description: 'QH 100001 VERY LONG MEMO THAT EXCEEDS TWENTY FIVE CHARS',
      returnUrl: 'https://app.quizhub.test/payments/ord_1',
      cancelUrl: 'https://app.quizhub.test/payments/ord_1',
      expiresAtUnixSeconds,
    });

    expect(instruction.provider).toBe('payos');
    expect(instruction.checkoutMode).toBe('qr_inline');
    expect(instruction.providerPaymentId).toBe('pl_100001');
    expect(instruction.qrPayload?.qrCode).toBe('000201010212...');

    const rawSentBody = captured[0]?.init?.body;
    const sentBody = JSON.parse(typeof rawSentBody === 'string' ? rawSentBody : '{}') as {
      description: string;
      signature: string;
    };
    expect(sentBody.description.length).toBeLessThanOrEqual(25);
    expect(sentBody.signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it('normalizes PayOS status responses on getPaymentStatus', async () => {
    const fetchMock: FetchLike = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({
            code: '00',
            desc: 'success',
            data: {
              id: 'pl_100002',
              orderCode: 100002,
              amount: 50000,
              amountPaid: 50000,
              status: 'PAID',
              transactions: [{ amount: 50000, transactionDateTime: '2026-12-03T12:00:00Z' }],
            },
          }),
      } as unknown as Response),
    );

    const metrics = {
      observeGatewayLatency: jest.fn(),
    } as unknown as import('../../domain/services/payment-metrics.service').PaymentMetricsService;
    const adapter = new PayosGatewayAdapter(makeConfig(), makeLogger(), fetchMock, metrics);
    const status = await adapter.getPaymentStatus(100002);

    expect(status.status).toBe('PAID');
    expect(status.amountPaidMinor).toBe(50000);
    expect(status.paidAt).toBe('2026-12-03T12:00:00Z');
    expect(metrics.observeGatewayLatency).toHaveBeenCalledWith(
      'payos',
      'get_status',
      'ok',
      expect.any(Number),
    );
  });

  it('throws PaymentGatewayUnavailableError when PayOS returns non-00 code or HTTP error', async () => {
    const fetchMock: FetchLike = jest.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ code: '231', desc: 'Order already exists', data: null }),
      } as unknown as Response),
    );

    const adapter = new PayosGatewayAdapter(makeConfig(), makeLogger(), fetchMock);
    await expect(adapter.getPaymentStatus(100003)).rejects.toThrow(PaymentGatewayUnavailableError);
  });

  it('verifies valid webhooks, detects PayOS probe orderCode=123, and rejects invalid signatures', () => {
    const adapter = new PayosGatewayAdapter(makeConfig(), makeLogger());

    const probeData = {
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      reference: 'TF230204212323',
      currency: 'VND',
    };
    const probeEvent = adapter.verifyAndParseWebhook({
      headers: {},
      body: {
        code: '00',
        desc: 'success',
        success: true,
        data: probeData,
        signature: signPayosData(probeData, TEST_CHECKSUM_KEY),
      },
    });
    expect(probeEvent.isProbe).toBe(true);
    expect(probeEvent.providerEventId).toBe('payos:ref:TF230204212323');

    expect(() =>
      adapter.verifyAndParseWebhook({
        headers: {},
        body: {
          code: '00',
          success: true,
          data: probeData,
          signature: 'deadbeef',
        },
      }),
    ).toThrow(PaymentSignatureInvalidError);
  });
});

describe('FakePaymentGatewayAdapter', () => {
  it('supports createCheckout, status mutation, cancellation, and signed webhook verification', async () => {
    const adapter = new FakePaymentGatewayAdapter(makeConfig());
    const instruction = await adapter.createCheckout({
      orderId: 'ord_fake_1',
      attemptId: 'att_fake_1',
      providerOrderCode: 100050,
      amountMinor: 20000,
      currency: 'VND',
      description: 'QH 100050',
      returnUrl: 'https://app.quizhub.test/payments/ord_fake_1',
      cancelUrl: 'https://app.quizhub.test/payments/ord_fake_1',
      expiresAtUnixSeconds: Math.floor(Date.now() / 1000) + 900,
    });

    expect(instruction.provider).toBe('fake');
    expect(instruction.checkoutMode).toBe('qr_inline');
    expect(instruction.qrPayload?.amountMinor).toBe(20000);

    adapter.setSimulatedStatus(100050, 'PAID');
    const status = await adapter.getPaymentStatus(100050);
    expect(status.status).toBe('PAID');
    expect(status.amountPaidMinor).toBe(20000);

    const data = { orderCode: 100050, amount: 20000, currency: 'VND', reference: 'FAKE_REF_1' };
    const event = adapter.verifyAndParseWebhook({
      headers: {},
      body: {
        code: '00',
        success: true,
        data,
        signature: signPayosData(data, TEST_CHECKSUM_KEY),
      },
    });
    expect(event.status).toBe('PAID');
    expect(event.providerOrderCode).toBe(100050);
  });
});

describe('payos-signature.util', () => {
  const SIG_TEST_KEY = 'test_payos_checksum_key_0123456789abcdef';

  it('serializes keys alphabetically and normalizes null/undefined values to empty strings', () => {
    const canonical = serializePayosData({
      orderCode: 100001,
      amount: 50000,
      counterAccountBankName: null,
      virtualAccountName: undefined,
      description: 'QH 100001',
    });

    expect(canonical).toBe(
      'amount=50000&counterAccountBankName=&description=QH 100001&orderCode=100001&virtualAccountName=',
    );
  });

  it('verifies a valid HMAC-SHA256 webhook signature', () => {
    const data = {
      orderCode: 100042,
      amount: 50000,
      description: 'QH 100042',
      accountNumber: '12345678',
      reference: 'FT2433800001',
      transactionDateTime: '2026-12-03 19:00:00',
      currency: 'VND',
      paymentLinkId: 'link_abc123',
      code: '00',
      desc: 'success',
      counterAccountBankId: null,
      counterAccountName: null,
    };

    const sig = signPayosData(data, SIG_TEST_KEY);
    expect(verifyPayosWebhookSignature(data, sig, SIG_TEST_KEY)).toBe(true);
    expect(verifyPayosWebhookSignature(data, sig.toUpperCase(), SIG_TEST_KEY)).toBe(true);
  });

  it('rejects tampered amounts, wrong keys, and malformed signatures', () => {
    const data = { orderCode: 100042, amount: 50000, currency: 'VND' };
    const sig = signPayosData(data, SIG_TEST_KEY);

    expect(verifyPayosWebhookSignature({ ...data, amount: 50001 }, sig, SIG_TEST_KEY)).toBe(false);
    expect(verifyPayosWebhookSignature(data, sig, 'wrong_key')).toBe(false);
    expect(verifyPayosWebhookSignature(data, 'not-a-hex-sig', SIG_TEST_KEY)).toBe(false);
    expect(verifyPayosWebhookSignature(data, '', SIG_TEST_KEY)).toBe(false);
    expect(verifyPayosWebhookSignature(data, undefined, SIG_TEST_KEY)).toBe(false);
  });

  it('signs create-payment-request using the required 5 sorted fields', () => {
    const sig = signPayosCreateRequest(
      {
        amount: 20000,
        cancelUrl: 'https://app.quizhub.test/payments/ord_1',
        description: 'QH 100001',
        orderCode: 100001,
        returnUrl: 'https://app.quizhub.test/payments/ord_1',
      },
      SIG_TEST_KEY,
    );

    expect(sig).toMatch(/^[0-9a-f]{64}$/);
  });
});
