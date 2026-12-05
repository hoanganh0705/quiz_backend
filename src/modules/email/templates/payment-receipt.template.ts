import { escapeHtml } from './escape';

export type PaymentReceiptTemplateParams = {
  fromName: string;
  kind: 'receipt' | 'refund';
  orderId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  coinsDelta?: number;
  occurredAt: string;
};

const formatCurrency = (amountMinor: number, currency: string): string => {
  if (currency.toUpperCase() === 'VND') {
    return `${amountMinor.toLocaleString('en-US')} VND`;
  }
  return `${(amountMinor / 100).toFixed(2)} ${currency.toUpperCase()}`;
};

export const renderPaymentReceiptEmail = (
  params: PaymentReceiptTemplateParams,
): { subject: string; html: string } => {
  const safeFromName = escapeHtml(params.fromName);
  const safeOrderId = escapeHtml(params.orderId);
  const safeProduct = escapeHtml(params.productName);
  const formattedAmount = escapeHtml(formatCurrency(params.amountMinor, params.currency));
  const safeDate = escapeHtml(params.occurredAt);
  const isRefund = params.kind === 'refund';

  const subject = isRefund
    ? `[${params.fromName}] Refund Processed — Order #${params.orderId.slice(0, 8)}`
    : `[${params.fromName}] Payment Receipt — ${params.productName}`;

  const heading = isRefund ? 'Your refund has been completed' : 'Thank you for your purchase!';
  const coinsLine =
    typeof params.coinsDelta === 'number' && params.coinsDelta > 0
      ? isRefund
        ? `<p style="margin:8px 0;color:#475569;">Coins adjusted: <strong>-${params.coinsDelta.toLocaleString('en-US')} coins</strong></p>`
        : `<p style="margin:8px 0;color:#059669;">Coins credited: <strong>+${params.coinsDelta.toLocaleString('en-US')} coins</strong></p>`
      : '';

  const html = `
<!doctype html>
<html>
  <body style="font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;padding:24px;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:28px;">
      <h1 style="font-size:20px;margin:0 0 12px;">${heading}</h1>
      <p style="margin:0 0 20px;color:#475569;">Here is your transaction summary from ${safeFromName}.</p>
      <div style="background:#f8fafc;border-radius:8px;padding:16px;margin-bottom:20px;">
        <p style="margin:6px 0;"><strong>Item:</strong> ${safeProduct}</p>
        <p style="margin:6px 0;"><strong>Amount:</strong> ${formattedAmount}</p>
        ${coinsLine}
        <p style="margin:6px 0;"><strong>Order ID:</strong> <code>${safeOrderId}</code></p>
        <p style="margin:6px 0;"><strong>Date:</strong> ${safeDate}</p>
      </div>
      <p style="font-size:13px;color:#64748b;margin:0;">If you have any questions about this transaction, reply to support with your Order ID.</p>
    </div>
  </body>
</html>`.trim();

  return { subject, html };
};
