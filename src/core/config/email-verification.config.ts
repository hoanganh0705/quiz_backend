import { ConfigType, registerAs } from '@nestjs/config';
import { parsePositiveIntEnv } from './env.parsers';

export const emailVerificationConfig = registerAs('emailVerification', () => ({
  tokenTtlSeconds: parsePositiveIntEnv(
    process.env.EMAIL_VERIFICATION_TOKEN_TTL_SECONDS,
    1_800,
    'EMAIL_VERIFICATION_TOKEN_TTL_SECONDS',
  ),
  baseUrl: process.env.EMAIL_VERIFICATION_BASE_URL ?? '',
}));

export type EmailVerificationConfig = ConfigType<typeof emailVerificationConfig>;
