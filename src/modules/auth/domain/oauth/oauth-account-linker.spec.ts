import type { PinoLogger } from 'nestjs-pino';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { IdGeneratorPort } from '@/common/utils/id-generator';
import type { OAuthAccountRepositoryPort } from './ports/oauth-account-repository.port';
import type { OutboxPort } from '../ports/outbox.port';
import type { UserRepositoryPort } from '../ports/user-repository.port';
import { OAuthAccountLinker } from './oauth-account-linker';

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

  const outbox = { scheduleEvent: jest.fn() } as unknown as OutboxPort;
  const idGen = { generate: jest.fn(() => 'id-1') } as unknown as IdGeneratorPort;

  let linker: OAuthAccountLinker;

  beforeEach(() => {
    jest.clearAllMocks();
    linker = new OAuthAccountLinker(oauthRepo, userRepo, outbox, idGen, makeLogger());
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
    ).rejects.toThrow(ConflictException);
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
      passwordHash: '__OAUTH_NO_PASSWORD__',
    });

    await expect(
      linker.unlinkFromAuthenticatedUser({ userId: 'user-1', provider: 'google' }),
    ).rejects.toThrow(BadRequestException);
    expect(oauthRepo.deleteByUserIdAndProvider).not.toHaveBeenCalled();
  });

  it('throws NotFoundException when unlinking a missing provider', async () => {
    userRepo.findActiveUserCredentialsById.mockResolvedValue({
      userId: 'user-1',
      email: 'u@example.com',
      passwordHash: 'argon2-hash',
    });
    oauthRepo.deleteByUserIdAndProvider.mockResolvedValue(false);

    await expect(
      linker.unlinkFromAuthenticatedUser({ userId: 'user-1', provider: 'google' }),
    ).rejects.toThrow(NotFoundException);
  });
});
