import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { AUTH_RATE_LIMIT_BUCKETS } from '@/core/config/auth-throttle.config';
import { MetricsRegistry } from '@/core/observability/metrics.registry';

import { CircuitOpenError } from '@/common/resilience/circuit-breaker';

import { SessionConfig } from '../config/session.config';
import { TokenConfig } from '../config/token.config';

import { RateLimitExceededError, TokenReuseDetectedError } from './errors';
import { CACHE_PROVIDER, type CacheProvider } from './ports/cache.provider';
import { SessionService } from './session.service';

import type { ResendOtpQuotaResult } from '@/common/ports/cache.provider';
import type { RefreshTokenPayload, SessionRequestContext } from '../types/auth-context.types';
import type { SessionRecord } from './ports/session-repository.port';

type RateLimitBucket =
  'login_ip' | 'login_user' | 'refresh_ip' | 'refresh_user' | 'verify_email_account';

const FAIL_OPEN_BUCKETS: ReadonlySet<RateLimitBucket> = new Set(['login_ip', 'refresh_ip']);
const FAIL_CLOSED_BUCKETS: ReadonlySet<RateLimitBucket> = new Set([
  'login_user',
  'refresh_user',
  'verify_email_account',
]);

const isComparableDeviceType = (value: string | null | undefined): boolean =>
  typeof value === 'string' && value.length > 0 && value !== 'unknown';

@Injectable()
export class SecurityService {
  private static readonly LOGIN_UNVERIFIED_VERIFICATION_EMAIL_COOLDOWN_SECONDS = 10 * 60;

  constructor(
    private readonly sessionConfig: SessionConfig,
    private readonly tokenConfig: TokenConfig,
    @Inject(CACHE_PROVIDER)
    private readonly cacheProvider: CacheProvider,
    private readonly sessionService: SessionService,
    @Optional()
    private readonly metricsRegistry?: MetricsRegistry,
    @InjectPinoLogger(SecurityService.name) private readonly logger?: PinoLogger,
  ) {}

  private getRateLimitConfig(bucket: RateLimitBucket): { limit: number; windowMs: number } {
    return AUTH_RATE_LIMIT_BUCKETS[bucket];
  }

  // Global ThrottlerGuard provides coarse, application-wide IP throttling; this Redis layer enforces auth-specific limits.
  private async enforceRateLimit(bucket: RateLimitBucket, key: string): Promise<void> {
    const { limit, windowMs } = this.getRateLimitConfig(bucket);
    const rateKey = `auth:rate_limit:${bucket}:${key}`;
    let count: number;
    try {
      count = await this.cacheProvider.incrementWindowCounter(rateKey, windowMs);
    } catch (error) {
      if (error instanceof CircuitOpenError) {
        if (FAIL_CLOSED_BUCKETS.has(bucket)) {
          this.logger?.warn({
            event: 'auth_rate_limit_fail_closed',
            bucket,
            key,
            circuitState: error.state,
          });
          throw new RateLimitExceededError();
        }
        if (FAIL_OPEN_BUCKETS.has(bucket)) {
          this.logger?.warn({
            event: 'auth_rate_limit_fail_open',
            bucket,
            key,
            circuitState: error.state,
          });
          this.metricsRegistry?.incAuthRateLimiterFailOpen(bucket);
          return;
        }
      }
      throw error;
    }

    if (count > limit) {
      this.logger?.warn({
        event: 'auth_rate_limit_exceeded',
        bucket,
        key,
        count,
        limit,
      });
      throw new RateLimitExceededError();
    }
  }

  async enforceLoginIpRateLimit(context: SessionRequestContext): Promise<void> {
    await this.enforceRateLimit('login_ip', context.ipAddress ?? 'unknown');
  }

  async enforceLoginUserRateLimit(userId: string): Promise<void> {
    await this.enforceRateLimit('login_user', userId);
  }

  async enforceLoginRateLimit(context: SessionRequestContext, userId?: string): Promise<void> {
    await this.enforceLoginIpRateLimit(context);

    if (userId) {
      await this.enforceLoginUserRateLimit(userId);
    }
  }

  async enforceRefreshRateLimit(context: SessionRequestContext, userId: string): Promise<void> {
    await this.enforceRateLimit('refresh_ip', context.ipAddress ?? 'unknown');
    await this.enforceRateLimit('refresh_user', userId);
  }

  async enforceVerifyEmailAccountRateLimit(normalizedEmailHash: string): Promise<void> {
    await this.enforceRateLimit('verify_email_account', normalizedEmailHash);
  }

  async acquireVerificationOtpResendQuota(
    userId: string,
    cooldownSeconds: number,
    hourlyLimit: number,
  ): Promise<'allowed' | 'cooldown'> {
    const cooldownKey = `auth:otp_resend:cooldown:${userId}`;
    const hourlyKey = `auth:otp_resend:hourly:${userId}`;
    const hourlyWindowSeconds = 3_600;

    let result: ResendOtpQuotaResult;
    try {
      result = await this.cacheProvider.acquireResendOtpQuota(
        cooldownKey,
        hourlyKey,
        cooldownSeconds,
        hourlyLimit,
        hourlyWindowSeconds,
      );
    } catch (error) {
      this.logger?.warn({
        event: 'auth_otp_resend_quota_fail_closed',
        userId,
        message: error instanceof Error ? error.message : 'Unknown redis error',
      });
      throw new RateLimitExceededError();
    }

    if (result.allowed) {
      return 'allowed';
    }

    if (result.reason === 'cooldown') {
      this.logger?.info({
        event: 'auth_otp_resend_cooldown_active',
        userId,
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return 'cooldown';
    }

    this.logger?.warn({
      event:
        result.reason === 'unavailable'
          ? 'auth_otp_resend_quota_fail_closed'
          : 'auth_otp_resend_hourly_limit_exceeded',
      userId,
      reason: result.reason,
      retryAfterSeconds: result.retryAfterSeconds,
    });
    throw new RateLimitExceededError();
  }

  async tryAcquireLoginUnverifiedVerificationEmailSlot(userId: string): Promise<boolean> {
    const cooldownKey = `auth:login_unverified_verification_email:${userId}`;

    try {
      return this.cacheProvider.setIfNotExistsWithTtlSeconds(
        cooldownKey,
        '1',
        SecurityService.LOGIN_UNVERIFIED_VERIFICATION_EMAIL_COOLDOWN_SECONDS,
      );
    } catch (error) {
      this.logger?.error({
        event: 'auth_login_unverified_verification_email_cooldown_failed',
        userId,
        message: error instanceof Error ? error.message : 'Unknown redis error',
      });

      return false;
    }
  }

  isRefreshTokenWithinGraceWindow(lastUsedAt: string, nowIso: string): boolean {
    const lastUsedMs = Date.parse(lastUsedAt);
    const nowMs = Date.parse(nowIso);

    if (!Number.isFinite(lastUsedMs) || !Number.isFinite(nowMs)) {
      return false;
    }

    return nowMs - lastUsedMs <= this.sessionConfig.refreshReuseGraceWindowMs;
  }

  isSameSessionContext(
    session: {
      deviceBrowser: string | null;
      deviceType: string;
    },
    context: SessionRequestContext,
  ): boolean {
    const hasSessionBrowser =
      typeof session.deviceBrowser === 'string' && session.deviceBrowser.length > 0;
    const hasContextBrowser =
      typeof context.deviceBrowser === 'string' && context.deviceBrowser.length > 0;
    const hasSessionDeviceType = isComparableDeviceType(session.deviceType);
    const hasContextDeviceType = isComparableDeviceType(context.deviceType);

    const canCompareBrowser = hasSessionBrowser && hasContextBrowser;
    const canCompareDeviceType = hasSessionDeviceType && hasContextDeviceType;

    const browserMatches = !canCompareBrowser || session.deviceBrowser === context.deviceBrowser;
    const deviceTypeMatches = !canCompareDeviceType || session.deviceType === context.deviceType;

    return browserMatches && deviceTypeMatches;
  }

  canUseRefreshReuseGraceWindow(
    session: SessionRecord,
    context: SessionRequestContext,
    nowIso: string,
  ): boolean {
    return (
      this.isRefreshTokenWithinGraceWindow(session.lastUsedAt, nowIso) &&
      this.isSameSessionContext(session, context)
    );
  }

  evaluateSessionBinding(
    session: {
      ipAddress: string | null;
      deviceBrowser: string | null;
      deviceOs: string | null;
      deviceType: string;
      userId: string;
      jti: string;
    },
    context: SessionRequestContext,
  ): { shouldReject: boolean } {
    const hasSessionIp = !!session.ipAddress;
    const hasRequestIp = !!context.ipAddress;
    const hasSessionDeviceBrowser = !!session.deviceBrowser;
    const hasRequestDeviceBrowser = !!context.deviceBrowser;
    const hasSessionDeviceType = isComparableDeviceType(session.deviceType);
    const hasRequestDeviceType = isComparableDeviceType(context.deviceType);

    const canCompareIp = hasSessionIp && hasRequestIp;
    const ipChanged = canCompareIp && session.ipAddress !== context.ipAddress;
    const deviceBrowserMismatch = hasSessionDeviceBrowser
      ? !hasRequestDeviceBrowser || session.deviceBrowser !== context.deviceBrowser
      : false;
    const deviceTypeMismatch = hasSessionDeviceType
      ? !hasRequestDeviceType || session.deviceType !== context.deviceType
      : false;
    const deviceMismatch = deviceBrowserMismatch || deviceTypeMismatch;

    if (!ipChanged && !deviceMismatch) {
      return { shouldReject: false };
    }

    this.logger?.warn({
      event: 'auth_refresh_session_binding_changed',
      userId: session.userId,
      hasStoredIpAddress: hasSessionIp,
      hasRequestIpAddress: hasRequestIp,
      ipChanged,
      deviceMismatch,
      strictMode: this.sessionConfig.enforceDeviceBinding,
    });

    return {
      shouldReject: this.sessionConfig.enforceDeviceBinding && deviceMismatch,
    };
  }

  async handleGraceWindowReuse(
    session: SessionRecord,
    context: SessionRequestContext,
    nowIso: string,
    payload: RefreshTokenPayload,
  ): Promise<boolean> {
    if (!this.canUseRefreshReuseGraceWindow(session, context, nowIso)) {
      return false;
    }

    const reuseCounterKey = `auth:refresh_reuse:${payload.jti}`;

    const parsedNowMs = Date.parse(nowIso);
    const nowUnixSeconds = Number.isFinite(parsedNowMs) ? Math.floor(parsedNowMs / 1000) : null;

    const maxRefreshSeconds = Math.max(
      this.tokenConfig.refresh.expiresInSeconds,
      this.sessionConfig.rememberMeTtlSeconds ?? this.tokenConfig.refresh.expiresInSeconds,
    );

    const remainingLifetimeSeconds =
      typeof payload.exp === 'number' &&
      Number.isFinite(payload.exp) &&
      typeof nowUnixSeconds === 'number'
        ? Math.max(1, payload.exp - nowUnixSeconds)
        : maxRefreshSeconds;

    const reuseCounterTtlSeconds = Math.min(remainingLifetimeSeconds, maxRefreshSeconds);

    const nextReuseCount = await this.cacheProvider.incrementCounterWithInitialTtlSeconds(
      reuseCounterKey,
      reuseCounterTtlSeconds,
    );

    if (nextReuseCount > 1) {
      this.logger?.warn({
        event: 'auth_refresh_reuse_grace_window_abuse_detected',
        userId: payload.sub,
        jti: payload.jti,
        sessionId: session.sessionId,
        reuseCount: nextReuseCount,
      });

      await this.sessionService.revokeAllActiveSessions(payload.sub);
      throw new TokenReuseDetectedError();
    }

    this.logger?.info({
      event: 'auth_refresh_reuse_within_grace_window',
      userId: payload.sub,
      sessionId: session.sessionId,
      reuseCount: nextReuseCount,
    });

    return true;
  }
}
