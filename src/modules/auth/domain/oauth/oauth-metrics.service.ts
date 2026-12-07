import { Injectable, Optional } from '@nestjs/common';

import { MetricsRegistry } from '@/core/observability/metrics.registry';

import type { OAuthProvider } from './oauth.types';

/**
 * Metrics service for OAuth authentication events.
 *
 * Records Prometheus counters directly into `MetricsRegistry` (`quiz_auth_oauth_events_total`)
 * rather than emitting duplicate Pino log lines on top of domain event logs.
 */
@Injectable()
export class OAuthMetricsService {
  constructor(@Optional() private readonly metricsRegistry?: MetricsRegistry) {}

  recordInvalidToken(provider: OAuthProvider): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_invalid_token');
  }

  recordAuthenticationFailed(provider: OAuthProvider, reason: string): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_authentication_failed', reason);
  }

  recordLoginSuccess(provider: OAuthProvider): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_login');
  }

  recordAccountCreated(provider: OAuthProvider): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_account_created');
  }

  recordAccountLinked(provider: OAuthProvider): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_account_linked');
  }

  recordLoginFailed(provider: OAuthProvider, reason: string): void {
    this.metricsRegistry?.incAuthOAuthEvent(provider, 'oauth_login_failed', reason);
  }
}
