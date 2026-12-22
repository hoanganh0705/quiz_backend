import type { PinoLogger } from 'nestjs-pino';
import { generateUuidV7, type IdGeneratorPort } from '@/common/utils/id-generator';
import type { SessionRequestContext } from '../../types/auth-context.types';
import type { UserRepositoryPort } from '../ports/user-repository.port';
import {
  OAuthAccountAlreadyLinkedError,
  OAuthAccountNotFoundError,
  OAuthUnlinkPasswordRequiredError,
} from './errors';
import { OAuthAccountLinker } from './oauth-account-linker';
import type { OAuthEventService } from './oauth-event.service';
import type { OAuthIdentityResolver } from './oauth-identity-resolver';
import { OAuthLoginService } from './oauth-login.service';
import type { OAuthSessionIssuer } from './oauth-session-issuer';
import { OAUTH_NO_PASSWORD_HASH } from './oauth.constants';
import type { OAuthAccountRepositoryPort } from './ports/oauth-account-repository.port';
import { deriveOAuthUsername } from './utils/derive-oauth-username';

function makeLogger(): PinoLogger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as PinoLogger;
}

describe('OAuthAccountLinker link/unlink management', () => {
  const oauthRepo = {
    findByProviderAndProviderUserId: jest.fn(),
    createOAuthUserWithLink: jest.fn(),
    linkOAuthAccountToExistingUser: jest.fn(),
    findByUserId: jest.fn(),
    deleteByUserIdAndProvider: jest.fn(),
  } as unknown as jest.Mocked<OAuthAccountRepositoryPort>;

  const userRepo = {
    findActiveUserCredentialsById: jest.fn(),
    findActiveIdentityById: jest.fn(),
    findActiveIdentityByEmail: jest.fn(),
  } as unknown as jest.Mocked<UserRepositoryPort>;

  const idGen = { generate: jest.fn(() => 'id-1') } as unknown as IdGeneratorPort;

  let linker: OAuthAccountLinker;

  beforeEach(() => {
    jest.clearAllMocks();
    linker = new OAuthAccountLinker(oauthRepo, userRepo, idGen, makeLogger());
  });

  it('rejects linking if providerUserId belongs to a different user', async () => {
    oauthRepo.findByProviderAndProviderUserId.mockResolvedValue({
      oauthAccountId: 'oa-1',
      userId: 'other-user',
      provider: 'google',
      providerUserId: 'g-1',
      createdAt: '2026-01-01T00:00:00Z',
    });

    await expect(
      linker.linkToAuthenticatedUser({
        userId: 'user-1',
        provider: 'google',
        providerUserId: 'g-1',
      }),
    ).rejects.toThrow(OAuthAccountAlreadyLinkedError);
  });

  it('rejects linking if the user already has a different account linked for the same provider', async () => {
    oauthRepo.findByProviderAndProviderUserId.mockResolvedValue(null);
    oauthRepo.findByUserId.mockResolvedValue([
      {
        oauthAccountId: 'oa-existing',
        userId: 'user-1',
        provider: 'google',
        providerUserId: 'g-existing',
        createdAt: '2026-01-01T00:00:00Z',
      },
    ]);

    await expect(
      linker.linkToAuthenticatedUser({
        userId: 'user-1',
        provider: 'google',
        providerUserId: 'g-new',
      }),
    ).rejects.toThrow(OAuthAccountAlreadyLinkedError);
    expect(oauthRepo.linkOAuthAccountToExistingUser).not.toHaveBeenCalled();
  });

  it('links Google account cleanly when unused', async () => {
    oauthRepo.findByProviderAndProviderUserId.mockResolvedValue(null);
    oauthRepo.findByUserId.mockResolvedValue([]);
    oauthRepo.linkOAuthAccountToExistingUser.mockResolvedValue({
      oauthAccountId: 'oa-2',
      userId: 'user-1',
      provider: 'google',
      providerUserId: 'g-2',
      createdAt: '2026-01-01T00:00:00Z',
    });

    const record = await linker.linkToAuthenticatedUser({
      userId: 'user-1',
      provider: 'google',
      providerUserId: 'g-2',
    });

    expect(record.oauthAccountId).toBe('oa-2');
    expect(oauthRepo.linkOAuthAccountToExistingUser).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'google',
      providerUserId: 'g-2',
    });
  });

  it('prevents unlinking Google when the user has no password configured', async () => {
    userRepo.findActiveUserCredentialsById.mockResolvedValue({
      userId: 'user-1',
      email: 'u@example.com',
      passwordHash: OAUTH_NO_PASSWORD_HASH,
    });

    await expect(
      linker.unlinkFromAuthenticatedUser({ userId: 'user-1', provider: 'google' }),
    ).rejects.toThrow(OAuthUnlinkPasswordRequiredError);
    expect(oauthRepo.deleteByUserIdAndProvider).not.toHaveBeenCalled();
  });

  it('throws OAuthAccountNotFoundError when unlinking a missing provider', async () => {
    userRepo.findActiveUserCredentialsById.mockResolvedValue({
      userId: 'user-1',
      email: 'u@example.com',
      passwordHash: 'argon2-hash',
    });
    oauthRepo.deleteByUserIdAndProvider.mockResolvedValue(false);

    await expect(
      linker.unlinkFromAuthenticatedUser({ userId: 'user-1', provider: 'google' }),
    ).rejects.toThrow(OAuthAccountNotFoundError);
  });
});

describe('OAuthLoginService — single IP + single User rate limit & sessionId propagation', () => {
  const baseContext: SessionRequestContext = {
    ipAddress: '10.0.0.1',
    userAgent: 'Mozilla/5.0',
    deviceBrowser: 'chrome',
    deviceOs: 'linux',
    deviceType: 'desktop',
  };

  it('enforces IP rate limit once and user rate limit once for an existing OAuth user', async () => {
    const identityResolver = {
      enforceIpRateLimit: jest.fn().mockResolvedValue(undefined),
      enforceUserRateLimit: jest.fn().mockResolvedValue(undefined),
      resolve: jest.fn().mockResolvedValue({
        providerUserId: 'google-sub-1',
        email: 'alice@example.com',
        emailVerified: true,
      }),
    } as unknown as OAuthIdentityResolver;

    const accountLinker = {
      findExistingLink: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        role: 'user',
      }),
    } as unknown as OAuthAccountLinker;

    const sessionIssuer = {
      issue: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        accessToken: 'acc',
        refreshToken: 'ref',
        sessionId: 'sess-oauth-1',
      }),
    } as unknown as OAuthSessionIssuer;

    const events = {
      publishLoginSuccess: jest.fn(),
      scheduleLoginIntegrationEvent: jest.fn().mockResolvedValue(undefined),
      emitLoginFailed: jest.fn().mockResolvedValue(undefined),
    } as unknown as OAuthEventService;

    const service = new OAuthLoginService(identityResolver, accountLinker, sessionIssuer, events);

    await service.login({ provider: 'google', authentication: { idToken: 'tok' } }, baseContext);

    expect(identityResolver.enforceIpRateLimit).toHaveBeenCalledTimes(1);
    expect(identityResolver.enforceUserRateLimit).toHaveBeenCalledTimes(1);
    expect(identityResolver.enforceUserRateLimit).toHaveBeenCalledWith('user-1');
    expect(events.scheduleLoginIntegrationEvent).toHaveBeenCalledWith(
      'user-1',
      'google',
      'sess-oauth-1',
    );
  });
});

describe('deriveOAuthUsername', () => {
  it('uses the random trailing UUIDv7 bytes so same-millisecond signups do not collide', () => {
    const id1 = generateUuidV7();
    const id2 = generateUuidV7();

    expect(id1.replace(/-/g, '').slice(0, 8)).toBe(id2.replace(/-/g, '').slice(0, 8));

    const u1 = deriveOAuthUsername('alex@gmail.com', id1);
    const u2 = deriveOAuthUsername('alex@company.com', id2);

    expect(u1).toBe(`alex_${id1.replace(/-/g, '').slice(-8)}`);
    expect(u2).toBe(`alex_${id2.replace(/-/g, '').slice(-8)}`);
    expect(u1).not.toBe(u2);
  });

  it('falls back to user_<suffix> when email local part has no alphanumeric characters', () => {
    const id = '019f5e13-1fca-76c3-b5a6-6215aec50db1';
    expect(deriveOAuthUsername('...@example.com', id)).toBe('user_aec50db1');
  });
});
