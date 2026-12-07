import { AuthLoginService } from './auth-login.service';

import type { PinoLogger } from 'nestjs-pino';
import type { IdGeneratorPort } from '@/common/utils/id-generator';
import type { SessionConfig } from '../config/session.config';
import type { SessionRequestContext } from '../types/auth-context.types';
import type { PasswordProvider } from './ports/password.provider';
import type { TokenProvider } from './ports/token.provider';
import type { UserRepositoryPort } from './ports/user-repository.port';
import type { SecurityService } from './security.service';
import type { SessionService } from './session.service';
import type { VerificationTokenService } from './verification-token.service';

const baseContext: SessionRequestContext = {
  ipAddress: '10.0.0.1',
  userAgent: 'Mozilla/5.0',
  deviceBrowser: 'chrome',
  deviceOs: 'linux',
  deviceType: 'desktop',
};

describe('AuthLoginService — single rate-limit accounting & rememberMe TTL', () => {
  it('enforces IP rate limit once and user rate limit once, passing rememberMe TTL to issueTokens', async () => {
    const userRepo = {
      findActiveByEmailWithPassword: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        role: 'user',
        passwordHash: 'hashed',
        isVerified: true,
      }),
    } as unknown as UserRepositoryPort;

    const tokenService = {
      issueTokens: jest.fn().mockResolvedValue({
        accessToken: 'acc',
        refreshToken: 'ref',
        refreshTokenJti: 'jti-1',
      }),
    } as unknown as TokenProvider;

    const passwordProvider = {
      verify: jest.fn().mockResolvedValue(true),
      getDummyHash: jest.fn().mockReturnValue('dummy'),
    } as unknown as PasswordProvider;

    const sessionService = {
      createSession: jest.fn().mockResolvedValue('sess-1'),
    } as unknown as SessionService;

    const securityService = {
      enforceLoginIpRateLimit: jest.fn().mockResolvedValue(undefined),
      enforceLoginUserRateLimit: jest.fn().mockResolvedValue(undefined),
    } as unknown as SecurityService;

    const verificationTokenService = {} as VerificationTokenService;
    const sessionConfig = {
      getRefreshTtlSeconds: jest.fn((rememberMe: boolean) => (rememberMe ? 2_592_000 : 86_400)),
    } as unknown as SessionConfig;
    const idGenerator = { generate: jest.fn().mockReturnValue('sess-1') } as IdGeneratorPort;
    const logger = { warn: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as PinoLogger;

    const service = new AuthLoginService(
      userRepo,
      tokenService,
      passwordProvider,
      sessionService,
      securityService,
      verificationTokenService,
      sessionConfig,
      idGenerator,
      logger,
    );

    const result = await service.login(
      { email: 'alice@example.com', password: 'Password123', rememberMe: true },
      baseContext,
    );

    expect(securityService.enforceLoginIpRateLimit).toHaveBeenCalledTimes(1);
    expect(securityService.enforceLoginUserRateLimit).toHaveBeenCalledTimes(1);
    expect(securityService.enforceLoginUserRateLimit).toHaveBeenCalledWith('user-1');
    expect(tokenService.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      'sess-1',
      2_592_000,
    );
    expect(result.rememberMe).toBe(true);
  });
});
