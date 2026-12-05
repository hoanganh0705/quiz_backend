import {
  serializePayosData,
  signPayosCreateRequest,
  signPayosData,
  verifyPayosWebhookSignature,
} from './payos-signature.util';

const TEST_CHECKSUM_KEY = 'test_payos_checksum_key_0123456789abcdef';

describe('payos-signature.util', () => {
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

    const sig = signPayosData(data, TEST_CHECKSUM_KEY);
    expect(verifyPayosWebhookSignature(data, sig, TEST_CHECKSUM_KEY)).toBe(true);
    expect(verifyPayosWebhookSignature(data, sig.toUpperCase(), TEST_CHECKSUM_KEY)).toBe(true);
  });

  it('rejects tampered amounts, wrong keys, and malformed signatures', () => {
    const data = { orderCode: 100042, amount: 50000, currency: 'VND' };
    const sig = signPayosData(data, TEST_CHECKSUM_KEY);

    expect(verifyPayosWebhookSignature({ ...data, amount: 50001 }, sig, TEST_CHECKSUM_KEY)).toBe(
      false,
    );
    expect(verifyPayosWebhookSignature(data, sig, 'wrong_key')).toBe(false);
    expect(verifyPayosWebhookSignature(data, 'not-a-hex-sig', TEST_CHECKSUM_KEY)).toBe(false);
    expect(verifyPayosWebhookSignature(data, '', TEST_CHECKSUM_KEY)).toBe(false);
    expect(verifyPayosWebhookSignature(data, undefined, TEST_CHECKSUM_KEY)).toBe(false);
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
      TEST_CHECKSUM_KEY,
    );

    expect(sig).toMatch(/^[0-9a-f]{64}$/);
  });
});
