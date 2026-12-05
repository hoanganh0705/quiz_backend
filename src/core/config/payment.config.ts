import { ConfigType, registerAs } from '@nestjs/config';
import type { PaymentGatewayAdapter } from './env.validation';

const parseBooleanEnv = (raw: string | undefined, fallback: boolean): boolean => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
};

const parseNonNegativeInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`Expected non-negative integer, got: ${raw}`);
  }
  return parsed;
};

const parsePositiveInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Expected positive integer, got: ${raw}`);
  }
  return parsed;
};

export const paymentConfig = registerAs('payment', () => {
  const adapterRaw = (process.env.PAYMENT_GATEWAY_ADAPTER ?? 'payos').trim().toLowerCase();
  const adapter: PaymentGatewayAdapter = adapterRaw === 'fake' ? 'fake' : 'payos';

  return {
    enabled: parseBooleanEnv(process.env.PAYMENTS_ENABLED, false),
    adapter,
    payos: {
      clientId: (process.env.PAYOS_CLIENT_ID ?? '').trim(),
      apiKey: (process.env.PAYOS_API_KEY ?? '').trim(),
      checksumKey: (process.env.PAYOS_CHECKSUM_KEY ?? '').trim(),
      apiBaseUrl: (process.env.PAYOS_API_BASE_URL ?? 'https://api-merchant.payos.vn').trim(),
    },
    returnBaseUrl: (process.env.PAYMENT_RETURN_BASE_URL ?? 'http://localhost:3000/payments').trim(),
    checkoutTtlSeconds: parsePositiveInt(process.env.PAYMENT_CHECKOUT_TTL_SECONDS, 900),
    maxPendingPerUser: parsePositiveInt(process.env.PAYMENT_MAX_PENDING_PER_USER, 3),
    verifyPullbackThresholdVnd: parseNonNegativeInt(
      process.env.PAYMENT_VERIFY_PULLBACK_THRESHOLD_VND,
      500_000,
    ),
    expiryCronOverride: (process.env.PAYMENT_EXPIRY_CRON_OVERRIDE ?? '*/1 * * * *').trim(),
    reconcileCronOverride: (process.env.PAYMENT_RECONCILE_CRON_OVERRIDE ?? '*/10 * * * *').trim(),
  };
});

export type PaymentConfig = ConfigType<typeof paymentConfig>;
