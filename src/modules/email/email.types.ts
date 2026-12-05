export type EmailJobDataBase = {
  email: string;
  token: string;
  userId?: string;
  correlationId?: string;
};

export type SendVerificationEmailJobData = EmailJobDataBase & {
  userId?: string;
};

export type SendPasswordResetEmailJobData = EmailJobDataBase & {
  userId: string;
};

export type SendPaymentReceiptEmailJobData = {
  email: string;
  userId: string;
  kind: 'receipt' | 'refund';
  orderId: string;
  productName: string;
  amountMinor: number;
  currency: string;
  coinsDelta?: number;
  occurredAt: string;
  correlationId?: string;
};
