import { renderPaymentReceiptEmail } from './payment-receipt.template';

describe('renderPaymentReceiptEmail', () => {
  it('renders a payment receipt with escaped HTML and VND formatting', () => {
    const result = renderPaymentReceiptEmail({
      fromName: 'QuizHub',
      kind: 'receipt',
      orderId: '01950000-0000-7000-8000-000000000001',
      productName: 'Popular <script>Pack</script>',
      amountMinor: 50_000,
      currency: 'VND',
      coinsDelta: 1_650,
      occurredAt: '2026-12-03T19:00:00.000Z',
    });

    expect(result.subject).toContain('Payment Receipt');
    expect(result.html).toContain('50,000 VND');
    expect(result.html).toContain('+1,650 coins');
    expect(result.html).not.toContain('<script>');
    expect(result.html).toContain('&lt;script&gt;');
  });

  it('renders a refund email cleanly', () => {
    const result = renderPaymentReceiptEmail({
      fromName: 'QuizHub',
      kind: 'refund',
      orderId: '01950000-0000-7000-8000-000000000002',
      productName: 'Starter Coin Pack',
      amountMinor: 20_000,
      currency: 'VND',
      coinsDelta: 500,
      occurredAt: '2026-12-03T19:30:00.000Z',
    });

    expect(result.subject).toContain('Refund Processed');
    expect(result.html).toContain('-500 coins');
  });
});
