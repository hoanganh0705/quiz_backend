import { Injectable } from '@nestjs/common';

import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { GoogleOAuthConfig } from '../../config/google-oauth.config';
import { InvalidOAuthTokenError } from '../../domain/oauth/errors';

import type {
  OAuthAuthenticationPayload,
  OAuthProviderPort,
  OAuthUserInfo,
} from '../../domain/oauth/ports/oauth-provider.port';

@Injectable()
export class GoogleOAuthAdapter implements OAuthProviderPort {
  readonly provider = 'google' as const;

  private client: OAuth2Client | null = null;

  constructor(
    private readonly googleConfig: GoogleOAuthConfig,
    @InjectPinoLogger(GoogleOAuthAdapter.name) private readonly logger: PinoLogger,
  ) {}

  private getClientAndClientId(): { client: OAuth2Client; clientId: string } {
    const clientId = this.googleConfig.clientId;
    if (!this.client) {
      this.client = new OAuth2Client(clientId);
    }
    return { client: this.client, clientId };
  }

  async authenticate(payload: OAuthAuthenticationPayload): Promise<OAuthUserInfo> {
    if (!payload.idToken) {
      this.logger.warn({
        event: 'oauth_invalid_token',
        provider: this.provider,
        reason: 'missing_id_token',
      });
      throw new InvalidOAuthTokenError('Google authentication requires an idToken');
    }

    try {
      const { client, clientId } = this.getClientAndClientId();
      const ticket = await client.verifyIdToken({
        idToken: payload.idToken,
        audience: clientId,
      });

      const payload_ = ticket.getPayload();
      if (!payload_) {
        this.logger.warn({
          event: 'oauth_invalid_token',
          provider: this.provider,
          reason: 'null_payload',
        });
        throw new InvalidOAuthTokenError('Google token payload is null');
      }

      const hostedDomain = this.googleConfig.hostedDomain;
      if (hostedDomain && payload_.hd !== hostedDomain) {
        this.logger.warn({
          event: 'oauth_invalid_token',
          provider: this.provider,
          reason: 'wrong_hosted_domain',
          expectedDomain: hostedDomain,
          actualDomain: payload_.hd ?? null,
        });
        throw new InvalidOAuthTokenError(`Must use a ${hostedDomain} Google account`);
      }

      return this.normalizePayload(payload_);
    } catch (error) {
      if (error instanceof InvalidOAuthTokenError) {
        throw error;
      }
      this.logger.warn({
        event: 'oauth_invalid_token',
        provider: this.provider,
        reason: error instanceof Error ? error.message : 'unknown_verification_error',
      });
      throw new InvalidOAuthTokenError('Google token validation failed');
    }
  }

  private normalizePayload(payload: TokenPayload): OAuthUserInfo {
    if (!payload.email) {
      // Google normally sets `email` on the ID token, but the contract does
      // not guarantee it. Treat its absence as an invalid token so callers
      // see the standard 401 instead of a runtime crash on `!.toLowerCase()`.
      throw new InvalidOAuthTokenError('Google token is missing the email claim');
    }
    return {
      providerUserId: payload.sub,
      email: payload.email.toLowerCase(),
      emailVerified: payload.email_verified ?? false,
      displayName: payload.name ?? undefined,
      avatarUrl: payload.picture ?? undefined,
    };
  }
}
