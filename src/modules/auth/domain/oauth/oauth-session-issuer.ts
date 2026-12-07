import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import { SessionConfig } from '../../config/session.config';
import { toAuthIdentity } from '../../types/auth-context.types';
import { TOKEN_PROVIDER, type TokenProvider } from '../ports/token.provider';
import { SessionService } from '../session.service';

import type { UserRole } from '@/common/types/user-role.type';
import type { SessionRequestContext } from '../../types/auth-context.types';
import type { LoginResult } from '../../types/auth-result.types';
import type { OAuthProvider } from './oauth.types';

/**
 * OAuthSessionIssuer
 *
 * Responsible ONLY for:
 * - Token issuance
 * - Session creation
 *
 * Rate-limit enforcement is owned by OAuthLoginService / OAuthIdentityResolver
 * so counters are never incremented multiple times per request.
 */
@Injectable()
export class OAuthSessionIssuer {
  constructor(
    private readonly sessionService: SessionService,
    private readonly sessionConfig: SessionConfig,
    @Inject(TOKEN_PROVIDER) private readonly tokenService: TokenProvider,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
    @InjectPinoLogger(OAuthSessionIssuer.name) private readonly logger: PinoLogger,
  ) {}

  async issue(
    user: { userId: string; username: string; email: string; role: UserRole },
    context: SessionRequestContext,
    provider: OAuthProvider,
  ): Promise<LoginResult> {
    const identity = toAuthIdentity(user);

    const sessionId = this.idGenerator.generate();
    const refreshTtlSeconds = this.sessionConfig.getRefreshTtlSeconds(false);
    const tokens = await this.tokenService.issueTokens(identity, sessionId, refreshTtlSeconds);

    await this.sessionService.createSession(
      identity.userId,
      tokens.refreshToken,
      tokens.refreshTokenJti,
      context,
      sessionId,
      false,
    );

    this.logger.info({
      event: 'oauth_session_issued',
      userId: user.userId,
      provider,
      sessionId,
    });

    return {
      userId: identity.userId,
      username: identity.username,
      email: identity.email,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      sessionId,
    };
  }
}
