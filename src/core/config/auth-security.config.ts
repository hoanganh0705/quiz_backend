/**
 * Auth security configuration.
 * Provides typed access to auth-specific security policy environment variables.
 *
 * Controls password reuse enforcement, bcrypt cost, audit log retention,
 * and outbox retry/retention behavior.
 */
import { ConfigType, registerAs } from '@nestjs/config';

export const authSecurityConfig = registerAs('authSecurity', () => ({
  bcryptRounds: Number(process.env.BCRYPT_ROUNDS ?? 12),
  maxPasswordHistorySize: Number(process.env.PASSWORD_HISTORY_SIZE ?? 5),
  authAuditRetentionDays: Number(process.env.AUTH_AUDIT_RETENTION_DAYS ?? 365),
  outboxMaxRetries: Number(process.env.AUTH_OUTBOX_MAX_RETRIES ?? 8),
  outboxBaseDelaySeconds: Number(process.env.AUTH_OUTBOX_BASE_DELAY_SECONDS ?? 30),
  outboxRetentionDays: Number(process.env.OUTBOX_RETENTION_DAYS ?? 7),
}));

export type AuthSecurityConfig = ConfigType<typeof authSecurityConfig>;
