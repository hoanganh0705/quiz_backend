import { parseDurationToSeconds } from '@/core/utils/duration.util';
import { DEFAULT_RETRY_QUEUE_DLQ_KEYS } from './retry-queue.config';

export type NodeEnv = 'development' | 'test' | 'production';

const NODE_ENVS = ['development', 'test', 'production'] as const;
const EMAIL_PROVIDERS = ['resend'] as const;
const PAYMENT_GATEWAY_ADAPTERS = ['payos', 'fake'] as const;
const DATABASE_PROTOCOLS = ['postgres:', 'postgresql:'] as const;
const REDIS_PROTOCOLS = ['redis:', 'rediss:'] as const;

const parseRequiredString = (env: Record<string, unknown>, key: string): string => {
  const value = env[key];

  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string`);
  }

  return value.trim();
};

const MIN_SECRET_LENGTH = 32;
const MIN_SECRET_UNIQUE_CHARS = 16;

const parseHighEntropyString = (env: Record<string, unknown>, key: string): string => {
  const value = parseRequiredString(env, key);

  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${key} must be at least ${MIN_SECRET_LENGTH} characters long (got ${value.length}). Generate with: openssl rand -base64 32`,
    );
  }

  const unique = new Set(value).size;
  if (unique < MIN_SECRET_UNIQUE_CHARS) {
    throw new Error(
      `${key} must contain at least ${MIN_SECRET_UNIQUE_CHARS} distinct characters (got ${unique}). A repeating pattern is not secure.`,
    );
  }

  return value;
};

const parseStringWithDefault = (
  env: Record<string, unknown>,
  key: string,
  fallback: string,
): string => {
  const rawValue = env[key];

  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  if (typeof rawValue !== 'string') {
    throw new Error(`${key} must be a string`);
  }

  return rawValue.trim();
};

const parsePositiveInteger = (
  env: Record<string, unknown>,
  key: string,
  fallback?: number,
): number => {
  const rawValue = env[key];

  if (rawValue === undefined || rawValue === null || rawValue === '') {
    if (fallback !== undefined) {
      return fallback;
    }

    throw new Error(`${key} must be defined`);
  }

  let normalizedValue: string;

  if (typeof rawValue === 'number') {
    normalizedValue = String(rawValue);
  } else if (typeof rawValue === 'string') {
    normalizedValue = rawValue.trim();
  } else {
    throw new Error(`${key} must be a positive integer`);
  }

  const parsed = Number(normalizedValue);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${key} must be a positive integer`);
  }

  return parsed;
};

const parseBoolean = (env: Record<string, unknown>, key: string, fallback: boolean): boolean => {
  const rawValue = env[key];

  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  if (typeof rawValue === 'boolean') {
    return rawValue;
  }

  if (typeof rawValue !== 'string') {
    throw new Error(`${key} must be a boolean`);
  }

  const normalizedValue = rawValue.trim().toLowerCase();
  if (normalizedValue === 'true' || normalizedValue === '1' || normalizedValue === 'yes') {
    return true;
  }

  if (normalizedValue === 'false' || normalizedValue === '0' || normalizedValue === 'no') {
    return false;
  }

  throw new Error(`${key} must be a boolean`);
};

/**
 * Validates a URL with protocol enforcement.
 * @param env - Environment record
 * @param key - Environment variable key
 * @param allowedProtocols - Array of allowed protocol prefixes (e.g., ['postgres:', 'postgresql:'])
 * @param protocolDescription - Human-readable description for error messages (e.g., "postgres/postgresql")
 */
const parseUrl = (
  env: Record<string, unknown>,
  key: string,
  allowedProtocols: readonly string[],
  protocolDescription: string,
): string => {
  const url = parseRequiredString(env, key);

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`${key} must be a valid URL`);
  }

  const protocolWithColon = parsedUrl.protocol;

  if (!allowedProtocols.some((p) => protocolWithColon === p)) {
    throw new Error(`${key} must use ${protocolDescription} protocol. Got: ${protocolWithColon}`);
  }

  return url;
};

const parseOptionalUrl = (env: Record<string, unknown>, key: string, fallback: string): string => {
  const rawValue = env[key];

  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return fallback;
  }

  if (typeof rawValue !== 'string') {
    throw new Error(`${key} must be a string`);
  }

  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return fallback;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new Error(`${key} must be a valid URL. Got: ${trimmed}`);
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error(`${key} must use http or https protocol. Got: ${parsedUrl.protocol}`);
  }

  return trimmed;
};

/**
 * Resolve the Redis key prefix.
 *
 * Production deployments MUST set `REDIS_KEY_PREFIX` — an empty
 * value (or whitespace) fails boot because the consequence of an
 * unprefixed prod is silent key collisions across environments
 * sharing a Redis instance.
 *
 * Development and test environments default to `dev:` and `test:`
 * respectively when the variable is unset, so a developer that
 * forgets to set one never accidentally shares keys with another
 * environment.
 */
const parseRedisKeyPrefix = (env: Record<string, unknown>): string => {
  const nodeEnvRaw = env.NODE_ENV;
  const nodeEnv = typeof nodeEnvRaw === 'string' ? nodeEnvRaw.trim().toLowerCase() : '';

  const isProduction = nodeEnv === 'production';
  const isTest = nodeEnv === 'test';
  const fallback = isTest ? 'test:' : 'dev:';

  const raw = env.REDIS_KEY_PREFIX;
  const value = typeof raw === 'string' ? raw.trim() : '';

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

/**
 * Validates a value against a set of allowed enum values.
 * @param env - Environment record
 * @param key - Environment variable key
 * @param allowedValues - readonly tuple of allowed values
 * @param typeName - Human-readable type name for error messages
 */
const parseEnum = <T extends string>(
  env: Record<string, unknown>,
  key: string,
  allowedValues: readonly T[],
  typeName: string,
): T => {
  const rawValue = env[key];

  if (typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    throw new Error(`${key} must be a non-empty string for ${typeName}`);
  }

  const normalizedValue = rawValue.trim().toLowerCase() as T;

  if (!allowedValues.includes(normalizedValue)) {
    const allowedList = allowedValues.map((v) => `'${v}'`).join(', ');
    throw new Error(`${key} must be one of: ${allowedList}. Got: '${rawValue}'`);
  }

  return normalizedValue;
};

/**
 * Validates token expiration format.
 * Accepts: number (seconds), or number with unit suffix (e.g., 30s, 15m, 24h, 7d).
 */
const parseTokenExpiresIn = (env: Record<string, unknown>, key: string): string => {
  const rawValue = parseRequiredString(env, key).toLowerCase();
  // Delegate to the single authoritative duration parser (also rejects 0 / non-positive durations).
  parseDurationToSeconds(rawValue, key);
  return rawValue;
};

// ============================================
// Main Validation Function
// ============================================

/**
 * Validates all required environment variables at startup.
 * Fails fast if any required variable is missing or invalid.
 *
 * @returns All validated environment variables in their original top-level keys.
 *          The return shape is intentionally flat to match the original implementation.
 *
 * @example
 * // After ConfigModule.forRoot({ validate: validateEnv }), you can access:
 * configService.get('DATABASE_URL');
 * configService.get('JWT_ACCESS_TOKEN_SECRET');
 */
export const validateEnv = (env: Record<string, unknown>) => {
  // Database & Cache
  const databaseUrl = parseUrl(env, 'DATABASE_URL', DATABASE_PROTOCOLS, 'postgres/postgresql');
  const databasePoolMax = parsePositiveInteger(env, 'DATABASE_POOL_MAX', 10);
  const databasePoolIdleTimeoutMs = parsePositiveInteger(
    env,
    'DATABASE_POOL_IDLE_TIMEOUT_MS',
    30_000,
  );
  const databasePoolConnectionTimeoutMs = parsePositiveInteger(
    env,
    'DATABASE_POOL_CONNECTION_TIMEOUT_MS',
    10_000,
  );
  const databasePoolStatementTimeoutMs = parsePositiveInteger(
    env,
    'DATABASE_POOL_STATEMENT_TIMEOUT_MS',
    30_000,
  );
  const redisUrl = parseUrl(env, 'REDIS_URL', REDIS_PROTOCOLS, 'redis/rediss');
  const databaseReadReplicaUrl =
    typeof env.DATABASE_READ_REPLICA_URL === 'string' &&
    env.DATABASE_READ_REPLICA_URL.trim().length > 0
      ? env.DATABASE_READ_REPLICA_URL.trim()
      : null;
  if (databaseReadReplicaUrl !== null) {
    try {
      const replica = new URL(databaseReadReplicaUrl);
      if (!DATABASE_PROTOCOLS.some((p) => replica.protocol === p)) {
        throw new Error();
      }
    } catch {
      throw new Error('DATABASE_READ_REPLICA_URL must use postgres/postgresql protocol');
    }
  }
  const redisCircuitFailureThreshold = parsePositiveInteger(
    env,
    'REDIS_CIRCUIT_FAILURE_THRESHOLD',
    5,
  );
  const redisCircuitResetTimeoutMs = parsePositiveInteger(
    env,
    'REDIS_CIRCUIT_RESET_TIMEOUT_MS',
    30_000,
  );
  const redisKeyPrefix = parseRedisKeyPrefix(env);

  // JWT Configuration
  const jwtAccessTokenSecret = parseHighEntropyString(env, 'JWT_ACCESS_TOKEN_SECRET');
  const jwtRefreshTokenSecret = parseHighEntropyString(env, 'JWT_REFRESH_TOKEN_SECRET');
  const accessTokenExpiresIn = parseTokenExpiresIn(env, 'ACCESS_TOKEN_EXPIRES_IN');
  const refreshTokenExpiresIn = parseTokenExpiresIn(env, 'REFRESH_TOKEN_EXPIRES_IN');
  const jwtAccessTokenIssuer = parseRequiredString(env, 'JWT_ACCESS_TOKEN_ISSUER');
  const jwtAccessTokenAudience = parseRequiredString(env, 'JWT_ACCESS_TOKEN_AUDIENCE');

  // Sessions
  const refreshTokenCookieMaxAgeMs = parsePositiveInteger(env, 'REFRESH_TOKEN_COOKIE_MAX_AGE_MS');
  const sessionTtlSeconds = parsePositiveInteger(env, 'SESSION_TTL_SECONDS', 24 * 60 * 60);
  const rememberMeSessionTtlSeconds = parsePositiveInteger(
    env,
    'REMEMBER_ME_SESSION_TTL_SECONDS',
    30 * 24 * 60 * 60,
  );
  const maxActiveSessionsPerUser = parsePositiveInteger(env, 'MAX_ACTIVE_SESSIONS_PER_USER', 5);
  const refreshTokenReuseGraceWindowSeconds = parsePositiveInteger(
    env,
    'REFRESH_TOKEN_REUSE_GRACE_WINDOW_SECONDS',
    10,
  );
  const sessionBindingStrict = parseBoolean(env, 'SESSION_BINDING_STRICT', false);

  // Email Verification (6-digit OTP)
  const emailVerificationOtpSecret = parseHighEntropyString(env, 'EMAIL_VERIFICATION_OTP_SECRET');
  const emailVerificationOtpTtlSeconds = parsePositiveInteger(
    env,
    'EMAIL_VERIFICATION_OTP_TTL_SECONDS',
    600,
  );
  const emailVerificationOtpMaxAttempts = parsePositiveInteger(
    env,
    'EMAIL_VERIFICATION_OTP_MAX_ATTEMPTS',
    5,
  );
  const emailVerificationOtpResendCooldownSeconds = parsePositiveInteger(
    env,
    'EMAIL_VERIFICATION_OTP_RESEND_COOLDOWN_SECONDS',
    60,
  );
  const emailVerificationOtpResendHourlyLimit = parsePositiveInteger(
    env,
    'EMAIL_VERIFICATION_OTP_RESEND_HOURLY_LIMIT',
    5,
  );

  const passwordResetTokenTtlSeconds = parsePositiveInteger(
    env,
    'PASSWORD_RESET_TOKEN_TTL_SECONDS',
    3_600,
  );
  const passwordResetBaseUrl = parseOptionalUrl(
    env,
    'PASSWORD_RESET_BASE_URL',
    'http://localhost:3000/reset-password',
  );

  // Email Provider
  const emailProvider = parseEnum(env, 'EMAIL_PROVIDER', EMAIL_PROVIDERS, 'email provider');
  const emailFromAddress = parseRequiredString(env, 'EMAIL_FROM_ADDRESS');
  const emailFromName = parseRequiredString(env, 'EMAIL_FROM_NAME');
  const resendApiKey = parseRequiredString(env, 'RESEND_API_KEY');
  const emailSendTimeoutMs = parsePositiveInteger(env, 'EMAIL_SEND_TIMEOUT_MS', 5_000);
  const emailQueueConcurrency = parsePositiveInteger(env, 'EMAIL_QUEUE_CONCURRENCY', 5);
  const emailCircuitFailureThreshold = parsePositiveInteger(env, 'EMAIL_CB_FAILURE_THRESHOLD', 5);
  const emailCircuitResetTimeoutMs = parsePositiveInteger(env, 'EMAIL_CB_RESET_TIMEOUT_MS', 30_000);

  const storageAdapter = parseStringWithDefault(env, 'STORAGE_ADAPTER', 'r2').toLowerCase();
  if (storageAdapter !== 'r2' && storageAdapter !== 'fake') {
    throw new Error('STORAGE_ADAPTER must be one of: r2, fake');
  }

  const r2AccountId = typeof env.R2_ACCOUNT_ID === 'string' ? env.R2_ACCOUNT_ID.trim() : '';
  const r2AccessKeyId = typeof env.R2_ACCESS_KEY_ID === 'string' ? env.R2_ACCESS_KEY_ID.trim() : '';
  const r2SecretAccessKey =
    typeof env.R2_SECRET_ACCESS_KEY === 'string' ? env.R2_SECRET_ACCESS_KEY.trim() : '';
  const r2BucketName = parseStringWithDefault(env, 'R2_BUCKET_NAME', 'quiz-app-assets');
  const r2PublicUrl = typeof env.R2_PUBLIC_URL === 'string' ? env.R2_PUBLIC_URL.trim() : '';

  const port = parsePositiveInteger(env, 'PORT', 3000);
  const nodeEnv = parseEnum(env, 'NODE_ENV', NODE_ENVS, 'NODE_ENV');
  const isProduction = nodeEnv === 'production';

  if (isProduction && storageAdapter === 'fake') {
    throw new Error('STORAGE_ADAPTER="fake" is forbidden in production');
  }

  if (isProduction && storageAdapter === 'r2') {
    if (!r2AccountId) {
      throw new Error('R2_ACCOUNT_ID must be defined in production when STORAGE_ADAPTER is "r2"');
    }
    if (!r2AccessKeyId) {
      throw new Error(
        'R2_ACCESS_KEY_ID must be defined in production when STORAGE_ADAPTER is "r2"',
      );
    }
    if (!r2SecretAccessKey) {
      throw new Error(
        'R2_SECRET_ACCESS_KEY must be defined in production when STORAGE_ADAPTER is "r2"',
      );
    }
  }
  const corsOrigins = typeof env.CORS_ORIGINS === 'string' ? env.CORS_ORIGINS : '';

  const normalisedCorsOrigins = corsOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (nodeEnv === 'production' && normalisedCorsOrigins.length === 0) {
    throw new Error(
      'CORS_ORIGINS must be set in production (got empty list). ' +
        'Add comma-separated allowed origins to the environment.',
    );
  }

  const prometheusScrapeTokenRaw = env.PROMETHEUS_SCRAPE_TOKEN;
  const prometheusScrapeToken =
    typeof prometheusScrapeTokenRaw === 'string' && prometheusScrapeTokenRaw.trim().length > 0
      ? prometheusScrapeTokenRaw.trim()
      : null;
  if (nodeEnv === 'production' && prometheusScrapeToken === null) {
    throw new Error(
      'PROMETHEUS_SCRAPE_TOKEN must be set in production so the /metrics endpoint can authenticate Prometheus scrapes.',
    );
  }

  const trustProxy = parseBoolean(env, 'TRUST_PROXY', false);

  const appName = typeof env.APP_NAME === 'string' ? env.APP_NAME.trim() : 'Quiz API';
  const appVersion = typeof env.APP_VERSION === 'string' ? env.APP_VERSION.trim() : '1.0';
  const appDescription = typeof env.APP_DESCRIPTION === 'string' ? env.APP_DESCRIPTION.trim() : '';
  const appUrl = typeof env.APP_URL === 'string' ? env.APP_URL.trim() : '';

  const allowProdSeed = parseBoolean(env, 'ALLOW_PROD_SEED', false);
  if (nodeEnv === 'production' && allowProdSeed) {
    throw new Error(
      'ALLOW_PROD_SEED must not be true in production; this is an emergency escape hatch only.',
    );
  }

  const allowProdOutboxOperations = parseBoolean(env, 'ALLOW_PROD_OUTBOX_OPERATIONS', false);
  if (nodeEnv === 'production' && allowProdOutboxOperations) {
    throw new Error(
      'ALLOW_PROD_OUTBOX_OPERATIONS must not be true in production; this is an emergency escape hatch only.',
    );
  }

  // Auth security knobs (defaulted; rejected in production when nonsensical)
  const bcryptRounds = (() => {
    const val = parsePositiveInteger(env, 'BCRYPT_ROUNDS', 12);
    const minRounds = nodeEnv === 'test' ? 4 : 10;
    if (val < minRounds || val > 14) {
      throw new Error(`BCRYPT_ROUNDS must be an integer between ${minRounds} and 14 (got ${val})`);
    }
    return val;
  })();
  const passwordHistorySize = parsePositiveInteger(env, 'PASSWORD_HISTORY_SIZE', 5);
  const authAuditRetentionDays = parsePositiveInteger(env, 'AUTH_AUDIT_RETENTION_DAYS', 365);
  const authOutboxMaxRetries = parsePositiveInteger(env, 'AUTH_OUTBOX_MAX_RETRIES', 8);
  const authOutboxBaseDelaySeconds = parsePositiveInteger(
    env,
    'AUTH_OUTBOX_BASE_DELAY_SECONDS',
    30,
  );
  const outboxRetentionDays = parsePositiveInteger(env, 'OUTBOX_RETENTION_DAYS', 7);
  const authSessionInvalidationChannel = parseStringWithDefault(
    env,
    'AUTH_SESSION_INVALIDATION_CHANNEL',
    'auth:session:invalidate',
  );

  // Google OAuth (boot safety: missing GOOGLE_CLIENT_ID is allowed only in dev/test)
  const googleClientId = parseStringWithDefault(env, 'GOOGLE_CLIENT_ID', '');
  if (nodeEnv === 'production' && googleClientId.trim().length === 0) {
    throw new Error('GOOGLE_CLIENT_ID must be set in production for OAuth sign-in.');
  }
  const googleHostedDomain = parseStringWithDefault(env, 'GOOGLE_HOSTED_DOMAIN', '');

  // Runtime feature toggles
  const authThrottleDisabled = parseBoolean(env, 'AUTH_THROTTLE_DISABLED', false);
  if (isProduction && authThrottleDisabled) {
    throw new Error('AUTH_THROTTLE_DISABLED="true" is forbidden in production');
  }

  const disableRedisSocketAdapter = parseBoolean(env, 'DISABLE_REDIS_SOCKET_ADAPTER', false);
  const swaggerEnabled = parseBoolean(env, 'SWAGGER_ENABLED', false);

  // Retry queue DLQ keys (per tier) — must match event bus producers
  const retryQueueDlqAttemptKey = parseStringWithDefault(
    env,
    'RETRY_QUEUE_DLQ_ATTEMPT_KEY',
    DEFAULT_RETRY_QUEUE_DLQ_KEYS.attempt,
  );
  const retryQueueDlqCommentKey = parseStringWithDefault(
    env,
    'RETRY_QUEUE_DLQ_COMMENT_KEY',
    DEFAULT_RETRY_QUEUE_DLQ_KEYS.comment,
  );

  const softDeleteRetentionDays = (() => {
    const raw = env.SOFT_DELETE_RETENTION_DAYS;
    if (typeof raw !== 'string' || raw.trim() === '') {
      return 30;
    }
    const n = Number(raw.trim());
    if (!Number.isInteger(n) || n < 1 || n > 365) {
      throw new Error('SOFT_DELETE_RETENTION_DAYS must be an integer between 1 and 365');
    }
    return n;
  })();

  const supportEmail = parseStringWithDefault(env, 'SUPPORT_EMAIL', 'support@quizhub.com');
  const supportResponseSla = parseStringWithDefault(env, 'SUPPORT_RESPONSE_SLA', 'Under 4 hours');
  const supportBusinessHours = parseStringWithDefault(
    env,
    'SUPPORT_BUSINESS_HOURS',
    'Monday – Friday, 9am – 6pm EST',
  );

  // Payment Gateway Configuration (Phase 1: PayOS VietQR + dev/test Fake adapter)
  const paymentsEnabled = parseBoolean(env, 'PAYMENTS_ENABLED', false);
  const paymentGatewayAdapterRaw = parseStringWithDefault(env, 'PAYMENT_GATEWAY_ADAPTER', 'payos');
  const paymentGatewayAdapter = parseEnum(
    { PAYMENT_GATEWAY_ADAPTER: paymentGatewayAdapterRaw },
    'PAYMENT_GATEWAY_ADAPTER',
    PAYMENT_GATEWAY_ADAPTERS,
    'payment gateway adapter',
  );

  if (isProduction && paymentGatewayAdapter === 'fake') {
    throw new Error(
      'PAYMENT_GATEWAY_ADAPTER must not be "fake" in production; configure a real gateway adapter (e.g. "payos").',
    );
  }

  const payosClientId = parseStringWithDefault(env, 'PAYOS_CLIENT_ID', '');
  const payosApiKey = parseStringWithDefault(env, 'PAYOS_API_KEY', '');
  const payosChecksumKey = parseStringWithDefault(env, 'PAYOS_CHECKSUM_KEY', '');
  const payosApiBaseUrl = parseOptionalUrl(
    env,
    'PAYOS_API_BASE_URL',
    'https://api-merchant.payos.vn',
  );

  const paymentReturnBaseUrl = parseOptionalUrl(
    env,
    'PAYMENT_RETURN_BASE_URL',
    'http://localhost:3000/payments',
  );

  const paymentCheckoutTtlSeconds = (() => {
    const val = parsePositiveInteger(env, 'PAYMENT_CHECKOUT_TTL_SECONDS', 900);
    if (val < 300 || val > 3_600) {
      throw new Error('PAYMENT_CHECKOUT_TTL_SECONDS must be an integer between 300 and 3600');
    }
    return val;
  })();

  const paymentMaxPendingPerUser = parsePositiveInteger(env, 'PAYMENT_MAX_PENDING_PER_USER', 3);

  const paymentVerifyPullbackThresholdVnd = (() => {
    const raw = env.PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND;
    if (raw === undefined || raw === null || raw === '') {
      return 500_000;
    }
    let normalized: string;
    if (typeof raw === 'number') {
      normalized = String(raw);
    } else if (typeof raw === 'string') {
      normalized = raw.trim();
    } else {
      throw new Error('PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND must be a non-negative integer');
    }
    const parsed = Number(normalized);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error('PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND must be a non-negative integer');
    }
    return parsed;
  })();

  const paymentExpiryCronOverride = parseStringWithDefault(
    env,
    'PAYMENT_EXPIRY_CRON_OVERRIDE',
    '*/1 * * * *',
  );
  const paymentReconcileCronOverride = parseStringWithDefault(
    env,
    'PAYMENT_RECONCILE_CRON_OVERRIDE',
    '*/10 * * * *',
  );

  if (paymentsEnabled && paymentGatewayAdapter === 'payos') {
    if (!payosClientId) {
      throw new Error(
        'PAYOS_CLIENT_ID must be defined when PAYMENTS_ENABLED is true and PAYMENT_GATEWAY_ADAPTER is "payos"',
      );
    }
    if (!payosApiKey) {
      throw new Error(
        'PAYOS_API_KEY must be defined when PAYMENTS_ENABLED is true and PAYMENT_GATEWAY_ADAPTER is "payos"',
      );
    }
    if (!payosChecksumKey) {
      throw new Error(
        'PAYOS_CHECKSUM_KEY must be defined when PAYMENTS_ENABLED is true and PAYMENT_GATEWAY_ADAPTER is "payos"',
      );
    }
    if (isProduction && payosChecksumKey.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `PAYOS_CHECKSUM_KEY must be at least ${MIN_SECRET_LENGTH} characters long in production`,
      );
    }
    if (isProduction) {
      const parsedReturnUrl = new URL(paymentReturnBaseUrl);
      if (parsedReturnUrl.protocol !== 'https:') {
        throw new Error(
          `PAYMENT_RETURN_BASE_URL must use https: protocol in production. Got: ${parsedReturnUrl.protocol}`,
        );
      }
    }
  }

  return {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_MAX: databasePoolMax,
    DATABASE_POOL_IDLE_TIMEOUT_MS: databasePoolIdleTimeoutMs,
    DATABASE_POOL_CONNECTION_TIMEOUT_MS: databasePoolConnectionTimeoutMs,
    DATABASE_POOL_STATEMENT_TIMEOUT_MS: databasePoolStatementTimeoutMs,
    DATABASE_READ_REPLICA_URL: databaseReadReplicaUrl,
    REDIS_URL: redisUrl,
    REDIS_CIRCUIT_FAILURE_THRESHOLD: redisCircuitFailureThreshold,
    REDIS_CIRCUIT_RESET_TIMEOUT_MS: redisCircuitResetTimeoutMs,
    REDIS_KEY_PREFIX: redisKeyPrefix,
    JWT_ACCESS_TOKEN_SECRET: jwtAccessTokenSecret,
    JWT_REFRESH_TOKEN_SECRET: jwtRefreshTokenSecret,
    ACCESS_TOKEN_EXPIRES_IN: accessTokenExpiresIn,
    REFRESH_TOKEN_EXPIRES_IN: refreshTokenExpiresIn,
    REFRESH_TOKEN_COOKIE_MAX_AGE_MS: refreshTokenCookieMaxAgeMs,
    SESSION_TTL_SECONDS: sessionTtlSeconds,
    REMEMBER_ME_SESSION_TTL_SECONDS: rememberMeSessionTtlSeconds,
    MAX_ACTIVE_SESSIONS_PER_USER: maxActiveSessionsPerUser,
    REFRESH_TOKEN_REUSE_GRACE_WINDOW_SECONDS: refreshTokenReuseGraceWindowSeconds,
    EMAIL_VERIFICATION_OTP_SECRET: emailVerificationOtpSecret,
    EMAIL_VERIFICATION_OTP_TTL_SECONDS: emailVerificationOtpTtlSeconds,
    EMAIL_VERIFICATION_OTP_MAX_ATTEMPTS: emailVerificationOtpMaxAttempts,
    EMAIL_VERIFICATION_OTP_RESEND_COOLDOWN_SECONDS: emailVerificationOtpResendCooldownSeconds,
    EMAIL_VERIFICATION_OTP_RESEND_HOURLY_LIMIT: emailVerificationOtpResendHourlyLimit,
    JWT_ACCESS_TOKEN_ISSUER: jwtAccessTokenIssuer,
    JWT_ACCESS_TOKEN_AUDIENCE: jwtAccessTokenAudience,
    SESSION_BINDING_STRICT: sessionBindingStrict,
    TRUST_PROXY: trustProxy,
    PORT: port,
    NODE_ENV: nodeEnv,
    CORS_ORIGINS: corsOrigins,
    PASSWORD_RESET_TOKEN_TTL_SECONDS: passwordResetTokenTtlSeconds,
    PASSWORD_RESET_BASE_URL: passwordResetBaseUrl,
    PROMETHEUS_SCRAPE_TOKEN: prometheusScrapeToken,
    EMAIL_PROVIDER: emailProvider,
    EMAIL_FROM_ADDRESS: emailFromAddress,
    EMAIL_FROM_NAME: emailFromName,
    RESEND_API_KEY: resendApiKey,
    EMAIL_SEND_TIMEOUT_MS: emailSendTimeoutMs,
    EMAIL_QUEUE_CONCURRENCY: emailQueueConcurrency,
    EMAIL_CB_FAILURE_THRESHOLD: emailCircuitFailureThreshold,
    EMAIL_CB_RESET_TIMEOUT_MS: emailCircuitResetTimeoutMs,
    STORAGE_ADAPTER: storageAdapter,
    R2_ACCOUNT_ID: r2AccountId,
    R2_ACCESS_KEY_ID: r2AccessKeyId,
    R2_SECRET_ACCESS_KEY: r2SecretAccessKey,
    R2_BUCKET_NAME: r2BucketName,
    R2_PUBLIC_URL: r2PublicUrl,
    APP_NAME: appName,
    APP_VERSION: appVersion,
    APP_DESCRIPTION: appDescription,
    APP_URL: appUrl,
    SOFT_DELETE_RETENTION_DAYS: softDeleteRetentionDays,
    ALLOW_PROD_SEED: allowProdSeed,
    ALLOW_PROD_OUTBOX_OPERATIONS: allowProdOutboxOperations,
    BCRYPT_ROUNDS: bcryptRounds,
    PASSWORD_HISTORY_SIZE: passwordHistorySize,
    AUTH_AUDIT_RETENTION_DAYS: authAuditRetentionDays,
    AUTH_OUTBOX_MAX_RETRIES: authOutboxMaxRetries,
    AUTH_OUTBOX_BASE_DELAY_SECONDS: authOutboxBaseDelaySeconds,
    OUTBOX_RETENTION_DAYS: outboxRetentionDays,
    AUTH_THROTTLE_DISABLED: authThrottleDisabled,
    AUTH_SESSION_INVALIDATION_CHANNEL: authSessionInvalidationChannel,
    GOOGLE_CLIENT_ID: googleClientId,
    GOOGLE_HOSTED_DOMAIN: googleHostedDomain,
    DISABLE_REDIS_SOCKET_ADAPTER: disableRedisSocketAdapter,
    SWAGGER_ENABLED: swaggerEnabled,
    RETRY_QUEUE_DLQ_ATTEMPT_KEY: retryQueueDlqAttemptKey,
    RETRY_QUEUE_DLQ_COMMENT_KEY: retryQueueDlqCommentKey,
    PAYMENTS_ENABLED: paymentsEnabled,
    PAYMENT_GATEWAY_ADAPTER: paymentGatewayAdapter,
    PAYOS_CLIENT_ID: payosClientId,
    PAYOS_API_KEY: payosApiKey,
    PAYOS_CHECKSUM_KEY: payosChecksumKey,
    PAYOS_API_BASE_URL: payosApiBaseUrl,
    PAYMENT_RETURN_BASE_URL: paymentReturnBaseUrl,
    PAYMENT_CHECKOUT_TTL_SECONDS: paymentCheckoutTtlSeconds,
    PAYMENT_MAX_PENDING_PER_USER: paymentMaxPendingPerUser,
    PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND: paymentVerifyPullbackThresholdVnd,
    PAYMENT_EXPIRY_CRON_OVERRIDE: paymentExpiryCronOverride,
    PAYMENT_RECONCILE_CRON_OVERRIDE: paymentReconcileCronOverride,
    SUPPORT_EMAIL: supportEmail,
    SUPPORT_RESPONSE_SLA: supportResponseSla,
    SUPPORT_BUSINESS_HOURS: supportBusinessHours,
  };
};

export type EmailProviderName = (typeof EMAIL_PROVIDERS)[number];
export type PaymentGatewayAdapter = (typeof PAYMENT_GATEWAY_ADAPTERS)[number];
