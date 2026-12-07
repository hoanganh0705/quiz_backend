import { AuthRefreshService } from './auth-refresh.service';
import { TokenReuseDetectedError } from './errors';

import type { PinoLogger } from 'nestjs-pino';
import type { SessionConfig } from '../config/session.config';
import type { SessionRequestContext } from '../types/auth-context.types';
import type { CryptoProvider } from './ports/crypto.provider';
import type { SessionRecord } from './ports/session-repository.port';
import type { TokenProvider } from './ports/token.provider';
import type { UserRepositoryPort } from './ports/user-repository.port';
import type { SecurityService } from './security.service';
import type { SessionService } from './session.service';

const baseContext: SessionRequestContext = {
  ipAddress: '10.0.0.1',
  userAgent: 'Mozilla/5.0',
  deviceBrowser: 'chrome',
  deviceOs: 'linux',
  deviceType: 'desktop',
};

const makeSession = (overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  sessionId: 'sess-1',
  jti: 'jti-1',
  userId: 'user-1',
  refreshTokenHash: 'aa'.repeat(32),
  ipAddress: '10.0.0.1',
  deviceBrowser: 'chrome',
  deviceOs: 'linux',
  deviceType: 'desktop',
  rememberMe: false,
  lastUsedAt: new Date().toISOString(),
  revokedAt: null,
  // Created 5 days ago, expires tomorrow — previously triggered the `> 2d` escalation bug!
  createdAt: new Date(Date.now() - 5 * 86400_000).toISOString(),
  expiresAt: new Date(Date.now() + 86400_000).toISOString(),
  ...overrides,
});

describe('AuthRefreshService — CAS rotation, session-scoped grace, and persisted rememberMe', () => {
  function makeDeps() {
    const tokenService = {
      verifyRefreshToken: jest.fn().mockResolvedValue({
        sub: 'user-1',
        jti: 'jti-1',
        sessionId: 'sess-1',
        iss: 'quiz',
        aud: 'quiz',
        iat: Math.floor(Date.now() / 1000),
      }),
      issueTokens: jest.fn().mockResolvedValue({
        accessToken: 'acc-2',
        refreshToken: 'ref-2',
        refreshTokenJti: 'jti-2',
      }),
    } as unknown as TokenProvider;

    const sessionService = {
      getSessionByJtiAndUserId: jest.fn().mockResolvedValue(makeSession()),
      isJtiDenied: jest.fn().mockReturnValue(false),
      findSessionByIdAndUserId: jest.fn().mockResolvedValue(null),
      findLatestActiveSessionByUserId: jest.fn().mockResolvedValue(null),
      rotateSession: jest.fn().mockResolvedValue({ rotated: true }),
      revokeAllActiveSessions: jest.fn().mockResolvedValue(undefined),
    } as unknown as SessionService;

    const securityService = {
      enforceRefreshRateLimit: jest.fn().mockResolvedValue(undefined),
      canUseRefreshReuseGraceWindow: jest.fn().mockReturnValue(false),
      handleGraceWindowReuse: jest.fn().mockResolvedValue(false),
      evaluateSessionBinding: jest.fn().mockReturnValue({ shouldReject: false }),
    } as unknown as SecurityService;

    const sessionConfig = {
      getRefreshTtlSeconds: jest.fn((rememberMe: boolean) => (rememberMe ? 2_592_000 : 86_400)),
    } as unknown as SessionConfig;

    const cryptoService = {
      hashSha256: jest.fn().mockReturnValue('aa'.repeat(32)),
    } as CryptoProvider;

    const userRepo = {
      findActiveIdentityById: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        role: 'user',
      }),
    } as unknown as UserRepositoryPort;

    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() } as unknown as PinoLogger;

    const service = new AuthRefreshService(
      tokenService,
      sessionService,
      securityService,
      sessionConfig,
      cryptoService,
      userRepo,
      logger,
    );

    return { service, tokenService, sessionService, securityService, sessionConfig };
  }

  it('preserves persisted rememberMe=false even when session age exceeds 2 days', async () => {
    const { service, tokenService, sessionService } = makeDeps();

    const result = await service.refreshToken('raw-ref-1', baseContext);

    expect(result.rememberMe).toBe(false);
    expect(tokenService.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
      'sess-1',
      86_400,
    );
    expect(sessionService.rotateSession).toHaveBeenCalledWith(
      'sess-1',
      'jti-1',
      expect.any(Object),
      baseContext,
      expect.any(String),
      false,
    );
  });

  it('rejects when session is revoked concurrently before CAS rotation commits', async () => {
    const { service, sessionService } = makeDeps();
    (sessionService.rotateSession as jest.Mock).mockResolvedValueOnce({
      rotated: false,
      reason: 'revoked_or_expired',
    });

    await expect(service.refreshToken('raw-ref-1', baseContext)).rejects.toBeInstanceOf(
      TokenReuseDetectedError,
    );
  });

  it('uses sessionId-scoped lookup (never latest active session) when payload carries sessionId', async () => {
    const { service, sessionService } = makeDeps();
    (sessionService.getSessionByJtiAndUserId as jest.Mock).mockResolvedValueOnce(null);

    await expect(service.refreshToken('raw-ref-1', baseContext)).rejects.toBeInstanceOf(
      TokenReuseDetectedError,
    );

    expect(sessionService.findSessionByIdAndUserId).toHaveBeenCalledWith(
      'sess-1',
      'user-1',
      expect.any(Number),
    );
    expect(sessionService.findLatestActiveSessionByUserId).not.toHaveBeenCalled();
  });
});
