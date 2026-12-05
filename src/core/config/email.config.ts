import { ConfigType, registerAs } from '@nestjs/config';
import { parsePositiveIntEnv } from './env.parsers';

export const emailConfig = registerAs('email', () => ({
  provider: process.env.EMAIL_PROVIDER ?? 'resend',
  fromAddress: process.env.EMAIL_FROM_ADDRESS ?? '',
  fromName: process.env.EMAIL_FROM_NAME ?? '',
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  sendTimeoutMs: parsePositiveIntEnv(
    process.env.EMAIL_SEND_TIMEOUT_MS,
    5_000,
    'EMAIL_SEND_TIMEOUT_MS',
  ),
  queueConcurrency: parsePositiveIntEnv(
    process.env.EMAIL_QUEUE_CONCURRENCY,
    5,
    'EMAIL_QUEUE_CONCURRENCY',
  ),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  circuitBreaker: {
    failureThreshold: parsePositiveIntEnv(
      process.env.EMAIL_CB_FAILURE_THRESHOLD,
      5,
      'EMAIL_CB_FAILURE_THRESHOLD',
    ),
    resetTimeoutMs: parsePositiveIntEnv(
      process.env.EMAIL_CB_RESET_TIMEOUT_MS,
      30_000,
      'EMAIL_CB_RESET_TIMEOUT_MS',
    ),
  },
}));

export type EmailConfig = ConfigType<typeof emailConfig>;
