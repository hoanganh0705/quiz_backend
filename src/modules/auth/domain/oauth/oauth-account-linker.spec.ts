import {
  OAuthAccountAlreadyLinkedError,
  OAuthAccountNotFoundError,
  OAuthUnlinkPasswordRequiredError,
} from './errors';
import { OAUTH_NO_PASSWORD_HASH } from './oauth.constants';
import { OAuthAccountLinker } from './oauth-account-linker';

import type { PinoLogger } from 'nestjs-pino';
import type { IdGeneratorPort } from '@/common/utils/id-generator';
import type { UserRepositoryPort } from '../ports/user-repository.port';
import type { OAuthAccountRepositoryPort } from './ports/oauth-account-repository.port';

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
