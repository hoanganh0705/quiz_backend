import { ConfigType, registerAs } from '@nestjs/config';
import { parsePositiveIntEnv } from './env.parsers';

export const passwordResetConfig = registerAs('passwordReset', () => ({
  tokenTtlSeconds: parsePositiveIntEnv(
    process.env.PASSWORD_RESET_TOKEN_TTL_SECONDS,
    3_600,
    'PASSWORD_RESET_TOKEN_TTL_SECONDS',
  ),
  baseUrl: process.env.PASSWORD_RESET_BASE_URL ?? 'http://localhost:3000/reset-password',
}));

export type PasswordResetConfig = ConfigType<typeof passwordResetConfig>;
