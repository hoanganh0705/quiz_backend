export type SendVerificationEmailJobData = {
  email: string;
  otp: string;
  userId: string;
  otpId: string;
  correlationId?: string;
};

export type SendPasswordResetEmailJobData = {
  email: string;
  token: string;
  userId: string;
  correlationId?: string;
};

export type SendPaymentReceiptEmailJobData = {
  email: string;
  userId: string;
  kind: 'receipt' | 'refund';
  orderId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  occurredAt: string;
  correlationId?: string;
};
