export const EMAIL_QUEUE_NAME = 'email';

export const EMAIL_QUEUE_TOKENS = {
  CONNECTION: Symbol('EMAIL_QUEUE_CONNECTION'),
  QUEUE: Symbol('EMAIL_QUEUE'),
  RESEND_CLIENT: Symbol('EMAIL_RESEND_CLIENT'),
} as const;

export const EMAIL_JOB_NAMES = {
  SEND_VERIFICATION_EMAIL: 'sendVerificationEmail',
  SEND_PASSWORD_RESET_EMAIL: 'sendPasswordResetEmail',
  SEND_PAYMENT_RECEIPT_EMAIL: 'sendPaymentReceiptEmail',
} as const;
