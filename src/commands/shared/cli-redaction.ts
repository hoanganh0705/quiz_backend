import { REDACT_PATHS } from '@/core/logger/pino.config';

/**
 * Pino redaction paths for CLI commands.
 *
 * Extends the HTTP-focused `REDACT_PATHS` from `@/core/logger/pino.config` with
 * top-level and one-level-nested secret keys that can appear in CLI metadata
 * objects (where `req.body.*` never exists).
 */
export const CLI_REDACT_PATHS = [
  ...REDACT_PATHS,
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'apiKey',
  'checksumKey',
  'signature',
  'databaseUrl',
  'connectionString',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.apiKey',
  '*.checksumKey',
] as const;

const SENSITIVE_KEY_PATTERN =
  /^(password|passwordhash|token|accesstoken|refreshtoken|secret|apikey|checksumkey|signature|email|ipaddress|revokedbyip|databaseurl|connectionstring)$/i;

/**
 * Recursively redacts sensitive / PII keys in arbitrary JSON objects (such as
 * `outbox_events.payload`) before rendering to terminal stdout.
 */
export const redactSensitiveValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveValue(item));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? '[REDACTED]' : redactSensitiveValue(val);
    }
    return out;
  }
  return value;
};
