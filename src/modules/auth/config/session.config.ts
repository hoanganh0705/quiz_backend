import { Inject, Injectable } from '@nestjs/common';

import { securityConfig, serverConfig, sessionsConfig } from '@/core/config';

import type {
  SecurityConfig as CoreSecurityConfig,
  ServerConfig as CoreServerConfig,
  SessionsConfig,
} from '@/core/config';

/**
 * Auth-domain wrapper around the core sessions and security typed configs.
 * Single authoritative source for session/refresh TTLs (standard vs rememberMe),
 * active session caps, reuse grace windows, and cookie security flags.
 */
@Injectable()
export class SessionConfig {
  constructor(
    @Inject(sessionsConfig.KEY)
    private readonly sessions: SessionsConfig,
    @Inject(securityConfig.KEY)
    private readonly security: CoreSecurityConfig,
    @Inject(serverConfig.KEY)
    private readonly server: CoreServerConfig,
  ) {}

  get refreshTokenCookieMaxAgeMs(): number {
    return this.sessions.refreshTokenCookieMaxAgeMs;
  }

  get sessionTtlSeconds(): number {
    return this.sessions.sessionTtlSeconds;
  }

  get rememberMeTtlSeconds(): number {
    return this.sessions.rememberMeTtlSeconds;
  }

  get rememberMeTtlMs(): number {
    return this.sessions.rememberMeTtlSeconds * 1_000;
  }

  getRefreshTtlSeconds(rememberMe: boolean = false): number {
    return rememberMe ? this.sessions.rememberMeTtlSeconds : this.sessions.sessionTtlSeconds;
  }

  getRefreshTtlMs(rememberMe: boolean = false): number {
    return this.getRefreshTtlSeconds(rememberMe) * 1_000;
  }

  get maxActiveSessionsPerUser(): number {
    return this.sessions.maxActiveSessionsPerUser;
  }

  get refreshReuseGraceWindowMs(): number {
    return this.sessions.refreshTokenReuseGraceWindowSeconds * 1_000;
  }

  get refreshReuseGraceWindowSeconds(): number {
    return this.sessions.refreshTokenReuseGraceWindowSeconds;
  }

  get enforceDeviceBinding(): boolean {
    return this.security.sessionBindingStrict;
  }

  get environment(): { isProduction: boolean } {
    return {
      isProduction: this.server.nodeEnv === 'production',
    };
  }
}
