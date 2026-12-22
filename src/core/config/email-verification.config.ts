import { ConfigType, registerAs } from '@nestjs/config';

import { parsePositiveIntEnv } from './env.parsers';

export const emailVerificationConfig = registerAs('emailVerification', () => ({
  otpSecret: (process.env.EMAIL_VERIFICATION_OTP_SECRET ?? '').trim(),
  otpTtlSeconds: parsePositiveIntEnv(
    process.env.EMAIL_VERIFICATION_OTP_TTL_SECONDS,
    600,
    'EMAIL_VERIFICATION_OTP_TTL_SECONDS',
  ),
  otpMaxAttempts: parsePositiveIntEnv(
    process.env.EMAIL_VERIFICATION_OTP_MAX_ATTEMPTS,
    5,
    'EMAIL_VERIFICATION_OTP_MAX_ATTEMPTS',
  ),
  otpResendCooldownSeconds: parsePositiveIntEnv(
    process.env.EMAIL_VERIFICATION_OTP_RESEND_COOLDOWN_SECONDS,
    60,
    'EMAIL_VERIFICATION_OTP_RESEND_COOLDOWN_SECONDS',
  ),
  otpResendHourlyLimit: parsePositiveIntEnv(
    process.env.EMAIL_VERIFICATION_OTP_RESEND_HOURLY_LIMIT,
    5,
    'EMAIL_VERIFICATION_OTP_RESEND_HOURLY_LIMIT',
  ),
}));

export type EmailVerificationConfig = ConfigType<typeof emailVerificationConfig>;
