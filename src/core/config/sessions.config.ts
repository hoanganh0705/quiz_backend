/**
 * Sessions configuration.
 * Provides typed access to session-related environment variables.
 */
import { ConfigType, registerAs } from '@nestjs/config';

const DEFAULT_SESSION_TTL_SECONDS = 24 * 60 * 60; // 1 day
const DEFAULT_REMEMBER_ME_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

export const sessionsConfig = registerAs('sessions', () => ({
  refreshTokenCookieMaxAgeMs: Number(process.env.REFRESH_TOKEN_COOKIE_MAX_AGE_MS ?? 604800000),
  sessionTtlSeconds: Number(process.env.SESSION_TTL_SECONDS ?? DEFAULT_SESSION_TTL_SECONDS),
  rememberMeTtlSeconds: Number(
    process.env.REMEMBER_ME_SESSION_TTL_SECONDS ?? DEFAULT_REMEMBER_ME_SESSION_TTL_SECONDS,
  ),
  maxActiveSessionsPerUser: Number(process.env.MAX_ACTIVE_SESSIONS_PER_USER ?? 5),
  refreshTokenReuseGraceWindowSeconds: Number(
    process.env.REFRESH_TOKEN_REUSE_GRACE_WINDOW_SECONDS ?? 10,
  ),
  authSessionInvalidationChannel:
    process.env.AUTH_SESSION_INVALIDATION_CHANNEL ?? 'auth:session:invalidate',
  tournamentQueueConcurrency: Number(process.env.TOURNAMENT_QUEUE_CONCURRENCY ?? 5),
}));

export type SessionsConfig = ConfigType<typeof sessionsConfig>;
