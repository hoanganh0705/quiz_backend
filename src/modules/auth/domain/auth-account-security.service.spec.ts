import type { PinoLogger } from 'nestjs-pino';

import { CryptoAdapter } from '../infrastructure/tokens/crypto.adapter';

import { AccountDeletionService } from './account-deletion.service';
import { ChangePasswordService } from './change-password.service';
import {
  InvalidCredentialsError,
  InvalidPasswordError,
  InvalidTokenError,
  PasswordReuseError,
} from './errors';
import { PasswordResetService } from './password-reset.service';

import type { PasswordResetConfig } from '../config/password-reset-token.config';
import type { SecurityConfig } from '../config/security.config';
import type { EmailProvider } from './ports/email.provider';
import type { PasswordProvider } from './ports/password.provider';
import type { UserRepositoryPort } from './ports/user-repository.port';
import type { SessionService } from './session.service';

const makeLogger = (): PinoLogger =>
  ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) as unknown as PinoLogger;

describe('PasswordResetService (Priority 1 — Password Reset & Session Revocation)', () => {
  const crypto = new CryptoAdapter();
  const resetConfig = { tokenTtlSeconds: 3600 } as PasswordResetConfig;
  const securityConfig = { maxPasswordHistorySize: 5 } as SecurityConfig;

  it('returns generic message without enumerating unknown emails', async () => {
    const userRepo = {
      findActiveVerificationStatusByEmail: jest.fn().mockResolvedValue(null),
      createPasswordResetToken: jest.fn(),
    } as unknown as UserRepositoryPort;
    const emailService = { enqueuePasswordResetEmail: jest.fn() } as unknown as EmailProvider;

    const service = new PasswordResetService(
      userRepo,
      crypto,
      {} as PasswordProvider,
      resetConfig,
      securityConfig,
      {} as SessionService,
      emailService,
      makeLogger(),
    );

    const res = await service.requestPasswordReset('nobody@example.com');
    expect(res.message).toContain('If the account exists');
    expect(userRepo.createPasswordResetToken).not.toHaveBeenCalled();
    expect(emailService.enqueuePasswordResetEmail).not.toHaveBeenCalled();
  });

  it('rejects replayed/expired tokens and reused historical passwords', async () => {
    const userRepo = {
      findActivePasswordResetTokenByHash: jest
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ userId: 'u-1', passwordResetTokenId: 'tok-1' }),
      findActiveUserCredentialsById: jest.fn().mockResolvedValue({ passwordHash: 'curr-hash' }),
      getRecentPasswordHashes: jest.fn().mockResolvedValue(['old-hash']),
    } as unknown as UserRepositoryPort;
    const passwordProvider = {
      verify: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    } as unknown as PasswordProvider;

    const service = new PasswordResetService(
      userRepo,
      crypto,
      passwordProvider,
      resetConfig,
      securityConfig,
      {} as SessionService,
      {} as EmailProvider,
      makeLogger(),
    );

    await expect(service.resetPassword('expired-token', 'NewPass123!')).rejects.toThrow(
      InvalidTokenError,
    );
    await expect(service.resetPassword('valid-token', 'ReusedOldPass!')).rejects.toThrow(
      PasswordReuseError,
    );
  });

  it('consumes reset token atomically and revokes all user sessions across replicas', async () => {
    const revokedSessions = [{ sessionId: 's-1', refreshTokenJti: 'j-1' }];
    const userRepo = {
      findActivePasswordResetTokenByHash: jest
        .fn()
        .mockResolvedValue({ userId: 'u-1', passwordResetTokenId: 'tok-1' }),
      findActiveUserCredentialsById: jest.fn().mockResolvedValue({ passwordHash: 'curr-hash' }),
      getRecentPasswordHashes: jest.fn().mockResolvedValue([]),
      consumePasswordResetTokenAndResetPassword: jest
        .fn()
        .mockResolvedValue({ userId: 'u-1', revokedSessions }),
    } as unknown as UserRepositoryPort;
    const passwordProvider = {
      verify: jest.fn().mockResolvedValue(false),
      hash: jest.fn().mockResolvedValue('new-hash'),
    } as unknown as PasswordProvider;
    const sessionService = {
      notifyAllUserSessionsRevoked: jest.fn().mockResolvedValue(undefined),
    } as unknown as SessionService;

    const service = new PasswordResetService(
      userRepo,
      crypto,
      passwordProvider,
      resetConfig,
      securityConfig,
      sessionService,
      {} as EmailProvider,
      makeLogger(),
    );

    await service.resetPassword('raw-token', 'BrandNewPass123!');

    expect(userRepo.consumePasswordResetTokenAndResetPassword).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenHash: crypto.hashSha256('raw-token'),
        passwordHash: 'new-hash',
      }),
    );
    expect(sessionService.notifyAllUserSessionsRevoked).toHaveBeenCalledWith(
      'u-1',
      revokedSessions,
      'password_reset_completed',
    );
  });
});

describe('ChangePasswordService (Priority 1 — Credential Check & Session Revocation)', () => {
  const securityConfig = { maxPasswordHistorySize: 5 } as SecurityConfig;

  it('rejects wrong current password and reused passwords, and revokes other sessions on success', async () => {
    const revokedSessions = [{ sessionId: 's-other', refreshTokenJti: 'j-other' }];
    const userRepo = {
      findActiveUserCredentialsById: jest.fn().mockResolvedValue({ passwordHash: 'curr-hash' }),
      getRecentPasswordHashes: jest.fn().mockResolvedValue([]),
      changePasswordAndRevokeOtherSessions: jest.fn().mockResolvedValue({ revokedSessions }),
    } as unknown as UserRepositoryPort;
    const passwordProvider = {
      verify: jest
        .fn()
        .mockResolvedValueOnce(false) // wrong current password
        .mockResolvedValueOnce(true) // valid current password
        .mockResolvedValueOnce(true) // new password matches current -> reuse
        .mockResolvedValueOnce(true) // valid current password
        .mockResolvedValueOnce(false), // new password is fresh
      hash: jest.fn().mockResolvedValue('fresh-hash'),
    } as unknown as PasswordProvider;
    const sessionService = {
      notifySessionsRevoked: jest.fn().mockResolvedValue(undefined),
    } as unknown as SessionService;

    const service = new ChangePasswordService(
      userRepo,
      passwordProvider,
      securityConfig,
      sessionService,
      makeLogger(),
    );

    await expect(service.changePassword('u-1', 'Wrong!', 'New1!', 's-curr')).rejects.toThrow(
      InvalidPasswordError,
    );
    await expect(service.changePassword('u-1', 'Curr!', 'Curr!', 's-curr')).rejects.toThrow(
      PasswordReuseError,
    );

    await service.changePassword('u-1', 'Curr!', 'BrandNew1!', 's-curr');
    expect(userRepo.changePasswordAndRevokeOtherSessions).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u-1', currentSessionId: 's-curr', passwordHash: 'fresh-hash' }),
    );
    expect(sessionService.notifySessionsRevoked).toHaveBeenCalledWith(
      revokedSessions,
      'password_changed',
    );
  });
});

describe('AccountDeletionService (Priority 1 — Re-authentication & Global Session Termination)', () => {
  it('rejects invalid password and atomically deletes account + revokes all sessions on valid password', async () => {
    const revokedSessions = [{ sessionId: 's-1', refreshTokenJti: 'j-1' }];
    const userRepo = {
      findActiveUserCredentialsById: jest.fn().mockResolvedValue({ passwordHash: 'curr-hash' }),
      deleteAccountAndRevokeSessions: jest.fn().mockResolvedValue({ revokedSessions }),
    } as unknown as UserRepositoryPort;
    const passwordProvider = {
      verify: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    } as unknown as PasswordProvider;
    const sessionService = {
      notifyAllUserSessionsRevoked: jest.fn().mockResolvedValue(undefined),
    } as unknown as SessionService;

    const service = new AccountDeletionService(
      userRepo,
      passwordProvider,
      sessionService,
      makeLogger(),
    );

    await expect(
      service.deleteAccountWithCredentialVerification('u-1', 'WrongPassword!'),
    ).rejects.toThrow(InvalidCredentialsError);
    expect(userRepo.deleteAccountAndRevokeSessions).not.toHaveBeenCalled();

    const res = await service.deleteAccountWithCredentialVerification('u-1', 'CorrectPassword!');
    expect(res.message).toContain('deleted');
    expect(sessionService.notifyAllUserSessionsRevoked).toHaveBeenCalledWith(
      'u-1',
      revokedSessions,
      'account_deleted',
    );
  });
});
