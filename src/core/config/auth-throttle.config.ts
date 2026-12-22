import { ConfigType, registerAs } from '@nestjs/config';

const isProduction = (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
const isDisabled = !isProduction && process.env.AUTH_THROTTLE_DISABLED === 'true';

const limitOrDisabled = (limit: number): number => (isDisabled ? 100_000_000 : limit);

export const AUTH_THROTTLE_VALUES = {
  register: { limit: limitOrDisabled(5), ttl: 60_000 },
  verifyEmail: { limit: limitOrDisabled(10), ttl: 60_000 },
  resendVerificationEmail: { limit: limitOrDisabled(5), ttl: 60_000 },
  login: { limit: limitOrDisabled(10), ttl: 60_000 },
  googleLogin: { limit: limitOrDisabled(10), ttl: 60_000 },
  forgotPassword: { limit: limitOrDisabled(3), ttl: 60_000 },
  resetPassword: { limit: limitOrDisabled(5), ttl: 60_000 },
  changePassword: { limit: limitOrDisabled(5), ttl: 60_000 },
  verifyPassword: { limit: limitOrDisabled(5), ttl: 60_000 },
  deleteAccount: { limit: limitOrDisabled(3), ttl: 60_000 },
  unlinkOAuth: { limit: limitOrDisabled(5), ttl: 60_000 },
  refreshToken: { limit: limitOrDisabled(30), ttl: 60_000 },
  checkAvailability: { limit: limitOrDisabled(10), ttl: 60_000 },
} as const;

export const AUTH_RATE_LIMIT_BUCKETS = {
  login_ip: { limit: AUTH_THROTTLE_VALUES.login.limit, windowMs: AUTH_THROTTLE_VALUES.login.ttl },
  login_user: { limit: limitOrDisabled(8), windowMs: 60_000 },
  refresh_ip: {
    limit: AUTH_THROTTLE_VALUES.refreshToken.limit,
    windowMs: AUTH_THROTTLE_VALUES.refreshToken.ttl,
  },
  refresh_user: { limit: limitOrDisabled(20), windowMs: 60_000 },
  verify_email_account: { limit: limitOrDisabled(10), windowMs: 15 * 60_000 },
} as const;

export const authThrottleConfig = registerAs('authThrottle', () => AUTH_THROTTLE_VALUES);

export type AuthThrottleConfig = ConfigType<typeof authThrottleConfig>;
