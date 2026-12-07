import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import { SessionConfig } from '../config/session.config';
import { toAuthIdentity } from '../types/auth-context.types';

import { InvalidCredentialsError } from './errors';
import { PASSWORD_PROVIDER, type PasswordProvider } from './ports/password.provider';
import { TOKEN_PROVIDER, type TokenProvider } from './ports/token.provider';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { SecurityService } from './security.service';
import { SessionService } from './session.service';
import { normalizeEmail } from './utils/normalization.utils';
import { VerificationTokenService } from './verification-token.service';

import type { SessionRequestContext } from '../types/auth-context.types';
import type { LoginResult } from '../types/auth-result.types';
import type { LoginCommand } from './types/auth-commands';

@Injectable()
export class AuthLoginService {
  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(TOKEN_PROVIDER)
    private readonly tokenService: TokenProvider,
    @Inject(PASSWORD_PROVIDER)
    private readonly passwordProvider: PasswordProvider,
    private readonly sessionService: SessionService,
    private readonly securityService: SecurityService,
    private readonly verificationTokenService: VerificationTokenService,
    private readonly sessionConfig: SessionConfig,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
    @InjectPinoLogger(AuthLoginService.name) private readonly logger: PinoLogger,
  ) {}

  async login(loginCommand: LoginCommand, context: SessionRequestContext): Promise<LoginResult> {
    await this.securityService.enforceLoginIpRateLimit(context);

    const normalizedEmail = normalizeEmail(loginCommand.email);
    const foundUser = await this.userRepository.findActiveByEmailWithPassword(normalizedEmail);

    if (!foundUser) {
      await this.passwordProvider.verify(
        loginCommand.password,
        this.passwordProvider.getDummyHash(),
      );
      this.logger.warn({ event: 'auth_login_failed' });
      throw new InvalidCredentialsError();
    }

    await this.securityService.enforceLoginUserRateLimit(foundUser.userId);

    if (!foundUser.isVerified) {
      await this.passwordProvider.verify(
        loginCommand.password,
        this.passwordProvider.getDummyHash(),
      );
      this.logger.warn({ event: 'auth_login_failed', userId: foundUser.userId });
      void this.securityService
        .tryAcquireLoginUnverifiedVerificationEmailSlot(foundUser.userId)
        .then((canEnqueue) => {
          if (!canEnqueue) return;
          return this.verificationTokenService.issueAndSendVerificationToken(
            foundUser.userId,
            foundUser.email,
          );
        })
        .catch((error) => {
          this.logger.error({
            event: 'auth_login_unverified_enqueue_failed',
            userId: foundUser.userId,
            message: error instanceof Error ? error.message : 'Unknown enqueue error',
          });
        });
      throw new InvalidCredentialsError();
    }

    const isPasswordValid = await this.passwordProvider.verify(
      loginCommand.password,
      foundUser.passwordHash,
    );
    if (!isPasswordValid) {
      this.logger.warn({ event: 'auth_login_invalid_password', userId: foundUser.userId });
      throw new InvalidCredentialsError();
    }

    const identity = toAuthIdentity(foundUser);
    const sessionId = this.idGenerator.generate();
    const rememberMe = Boolean(loginCommand.rememberMe);
    const refreshTtlSeconds = this.sessionConfig.getRefreshTtlSeconds(rememberMe);
    const tokens = await this.tokenService.issueTokens(identity, sessionId, refreshTtlSeconds);

    await this.sessionService.createSession(
      identity.userId,
      tokens.refreshToken,
      tokens.refreshTokenJti,
      context,
      sessionId,
      rememberMe,
    );

    return {
      userId: identity.userId,
      username: identity.username,
      email: identity.email,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      sessionId,
      rememberMe,
    };
  }
}
