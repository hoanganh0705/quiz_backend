/**
 * Shared environment variable parsing helpers — Single Source of Truth
 * for both `env.validation.ts` and all `registerAs(...)` config factories.
 */

export const parsePositiveIntEnv = (
  raw: string | undefined,
  fallback: number,
  keyName?: string,
): number => {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      keyName
        ? `${keyName} must be a positive integer, got '${raw}'`
        : `Expected positive integer, got '${raw}'`,
    );
  }
  return parsed;
};

export const parseNonNegativeIntEnv = (
  raw: string | undefined,
  fallback: number,
  keyName?: string,
): number => {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(
      keyName
        ? `${keyName} must be a non-negative integer, got '${raw}'`
        : `Expected non-negative integer, got '${raw}'`,
    );
  }
  return parsed;
};

export const parseBooleanEnv = (
  raw: string | undefined,
  fallback: boolean,
  keyName?: string,
): boolean => {
  if (raw === undefined || raw.trim() === '') {
    return fallback;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no') {
    return false;
  }
  throw new Error(
    keyName
      ? `${keyName} must be a boolean (true/false/1/0/yes/no), got '${raw}'`
      : `Expected boolean, got '${raw}'`,
  );
};

export const parseOptionalBooleanEnv = (
  raw: string | undefined,
  keyName?: string,
): boolean | undefined => {
  if (raw === undefined || raw.trim() === '') {
    return undefined;
  }
  return parseBooleanEnv(raw, false, keyName);
};

export const parseCorsOrigins = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

export const parseRedisKeyPrefixEnv = (
  rawPrefix: string | undefined,
  rawNodeEnv: string | undefined,
): string => {
  const nodeEnv = (rawNodeEnv ?? '').trim().toLowerCase();
  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';
  const fallback = isTest ? 'test:' : 'dev:';

  const value = typeof rawPrefix === 'string' ? rawPrefix.trim() : '';

  if (value.length === 0) {
    if (isProduction) {
      throw new Error('REDIS_KEY_PREFIX must be a non-empty string in production');
    }
    return fallback;
  }
  if (/\s/.test(value)) {
    throw new Error('REDIS_KEY_PREFIX must not contain whitespace');
  }
  return value;
};
