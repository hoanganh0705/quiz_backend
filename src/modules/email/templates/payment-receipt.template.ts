import { renderBaseEmailLayout } from './base-layout.template';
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

  const contentHtml = `                <h1 style="font-size:20px;margin:0 0 12px;color:#1a1a2e;">${heading}</h1>
                <p style="margin:0 0 20px;color:#6b7280;font-size:15px;line-height:1.6;">Here is your transaction summary from ${safeFromName}.</p>
                <div style="background:#f8fafc;border-radius:8px;padding:16px;margin-bottom:20px;color:#0f172a;">
                  <p style="margin:6px 0;"><strong>Item:</strong> ${safeProduct}</p>
                  <p style="margin:6px 0;"><strong>Amount:</strong> ${formattedAmount}</p>
                  ${coinsLine}
                  <p style="margin:6px 0;"><strong>Order ID:</strong> <code>${safeOrderId}</code></p>
                  <p style="margin:6px 0;"><strong>Date:</strong> ${safeDate}</p>
                </div>
                <p style="font-size:13px;color:#9ca3af;margin:0;line-height:1.6;">If you have any questions about this transaction, reply to support with your Order ID.</p>`;

  const html = renderBaseEmailLayout({
    title: isRefund ? 'Refund Processed' : 'Payment Receipt',
    fromName: params.fromName,
    contentHtml,
  });

  return { subject, html };
};
