import { AuthRegistrationService } from './auth-registration.service';

import type { PinoLogger } from 'nestjs-pino';
import type { CryptoProvider } from './ports/crypto.provider';
import type { PasswordProvider } from './ports/password.provider';
import type { UserRepositoryPort } from './ports/user-repository.port';
import type { VerificationTokenService } from './verification-token.service';

describe('AuthRegistrationService — anti-enumeration & duplicate conflict handling', () => {
  it('returns generic acknowledgement instead of throwing 500 when username/email unique constraint collides', async () => {
    const userRepo = {
      findActiveVerificationStatusByEmail: jest.fn().mockResolvedValue(null),
      createUserWithPasswordHistory: jest.fn().mockResolvedValue(null),
    } as unknown as UserRepositoryPort;

    const passwordProvider = {
      hash: jest.fn().mockResolvedValue('hashed'),
      verify: jest.fn().mockResolvedValue(false),
      getDummyHash: jest.fn().mockReturnValue('dummy'),
    } as unknown as PasswordProvider;

    const verificationTokenService = {
      issueAndSendVerificationToken: jest.fn(),
    } as unknown as VerificationTokenService;

    const service = new AuthRegistrationService(
      userRepo,
      {} as CryptoProvider,
      passwordProvider,
      verificationTokenService,
      { warn: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as PinoLogger,
    );

    const res = await service.register({
      username: 'taken_user',
      email: 'new@example.com',
      password: 'Password123',
    });

    expect(res).toEqual({
      message: 'If your registration can be completed, a verification email will be sent.',
    });
    expect(verificationTokenService.issueAndSendVerificationToken).not.toHaveBeenCalled();
  });

  it('performs dummy bcrypt verification when email already exists to equalize response timing', async () => {
    const userRepo = {
      findActiveVerificationStatusByEmail: jest.fn().mockResolvedValue({
        userId: 'u-1',
        email: 'existing@example.com',
        isVerified: true,
      }),
    } as unknown as UserRepositoryPort;

    const passwordProvider = {
      hash: jest.fn(),
      verify: jest.fn().mockResolvedValue(false),
      getDummyHash: jest.fn().mockReturnValue('dummy-hash'),
    } as unknown as PasswordProvider;

    const service = new AuthRegistrationService(
      userRepo,
      {} as CryptoProvider,
      passwordProvider,
      {} as VerificationTokenService,
      { warn: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as PinoLogger,
    );

    const res = await service.register({
      username: 'alice',
      email: 'existing@example.com',
      password: 'Password123',
    });

    expect(passwordProvider.verify).toHaveBeenCalledWith('Password123', 'dummy-hash');
    expect(res.message).toContain('verification email will be sent');
  });
});
