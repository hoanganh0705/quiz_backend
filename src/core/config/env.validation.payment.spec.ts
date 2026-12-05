import { validateEnv } from './env.validation';

const baseProdEnv = (): Record<string, unknown> => ({
  DATABASE_URL: 'postgres://app:pw@localhost:5432/quizdb',
  REDIS_URL: 'redis://localhost:6379',
  REDIS_KEY_PREFIX: 'prod:',
  JWT_ACCESS_TOKEN_SECRET: 'AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRrSsTtUuVvWwXxYyZz01',
  JWT_REFRESH_TOKEN_SECRET: 'AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRrSsTtUuVvWwXxYyZz10',
  JWT_ACCESS_TOKEN_ISSUER: 'quiz-backend',
  JWT_ACCESS_TOKEN_AUDIENCE: 'quiz-client',
  ACCESS_TOKEN_EXPIRES_IN: '15m',
  REFRESH_TOKEN_EXPIRES_IN: '7d',
  REFRESH_TOKEN_COOKIE_MAX_AGE_MS: '604800000',
  EMAIL_FROM_ADDRESS: 'noreply@example.com',
  EMAIL_FROM_NAME: 'Quiz',
  EMAIL_PROVIDER: 'resend',
  RESEND_API_KEY: 're_test',
  STORAGE_ADAPTER: 'r2',
  R2_ACCOUNT_ID: 'test-account-id',
  R2_ACCESS_KEY_ID: 'test-access-key-id',
  R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
  NODE_ENV: 'production',
  PORT: '8080',
  CORS_ORIGINS: 'https://app.example.com',
  PROMETHEUS_SCRAPE_TOKEN: 'test-prometheus-token',
  GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
});

describe('validateEnv — payment configuration', () => {
  it('defaults safely when payments are disabled', () => {
    const result = validateEnv(baseProdEnv());

    expect(result.PAYMENTS_ENABLED).toBe(false);
    expect(result.PAYMENT_GATEWAY_ADAPTER).toBe('payos');
    expect(result.PAYMENT_CHECKOUT_TTL_SECONDS).toBe(900);
    expect(result.PAYMENT_MAX_PENDING_PER_USER).toBe(3);
    expect(result.PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND).toBe(500_000);
  });

  it('refuses to boot with PAYMENT_GATEWAY_ADAPTER=fake in production', () => {
    const env = {
      ...baseProdEnv(),
      PAYMENT_GATEWAY_ADAPTER: 'fake',
    };

    expect(() => validateEnv(env)).toThrow(
      /PAYMENT_GATEWAY_ADAPTER must not be "fake" in production/,
    );
  });

  it('allows PAYMENT_GATEWAY_ADAPTER=fake in development and test', () => {
    const devResult = validateEnv({
      ...baseProdEnv(),
      NODE_ENV: 'development',
      PAYMENTS_ENABLED: 'true',
      PAYMENT_GATEWAY_ADAPTER: 'fake',
    });

    expect(devResult.PAYMENTS_ENABLED).toBe(true);
    expect(devResult.PAYMENT_GATEWAY_ADAPTER).toBe('fake');
  });

  it('requires PayOS credentials and https return URL in production when enabled', () => {
    const missingClient = {
      ...baseProdEnv(),
      PAYMENTS_ENABLED: 'true',
      PAYMENT_GATEWAY_ADAPTER: 'payos',
    };
    expect(() => validateEnv(missingClient)).toThrow(/PAYOS_CLIENT_ID must be defined/);

    const shortChecksum = {
      ...baseProdEnv(),
      PAYMENTS_ENABLED: 'true',
      PAYMENT_GATEWAY_ADAPTER: 'payos',
      PAYOS_CLIENT_ID: 'client-123',
      PAYOS_API_KEY: 'api-key-123',
      PAYOS_CHECKSUM_KEY: 'short-key',
      PAYMENT_RETURN_BASE_URL: 'https://app.example.com/payments',
    };
    expect(() => validateEnv(shortChecksum)).toThrow(
      /PAYOS_CHECKSUM_KEY must be at least 32 characters long in production/,
    );

    const insecureReturnUrl = {
      ...baseProdEnv(),
      PAYMENTS_ENABLED: 'true',
      PAYMENT_GATEWAY_ADAPTER: 'payos',
      PAYOS_CLIENT_ID: 'client-123',
      PAYOS_API_KEY: 'api-key-123',
      PAYOS_CHECKSUM_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef',
      PAYMENT_RETURN_BASE_URL: 'http://app.example.com/payments',
    };
    expect(() => validateEnv(insecureReturnUrl)).toThrow(
      /PAYMENT_RETURN_BASE_URL must use https: protocol in production/,
    );

    const validProd = {
      ...insecureReturnUrl,
      PAYMENT_RETURN_BASE_URL: 'https://app.example.com/payments',
      PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND: '0',
    };
    const parsed = validateEnv(validProd);
    expect(parsed.PAYMENTS_ENABLED).toBe(true);
    expect(parsed.PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND).toBe(0);
  });

  it('validates checkout TTL bounds and pullback threshold', () => {
    expect(() =>
      validateEnv({
        ...baseProdEnv(),
        PAYMENT_CHECKOUT_TTL_SECONDS: '120',
      }),
    ).toThrow(/PAYMENT_CHECKOUT_TTL_SECONDS must be an integer between 300 and 3600/);

    expect(() =>
      validateEnv({
        ...baseProdEnv(),
        PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND: '-1',
      }),
    ).toThrow(/PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND must be a non-negative integer/);
  });
});
