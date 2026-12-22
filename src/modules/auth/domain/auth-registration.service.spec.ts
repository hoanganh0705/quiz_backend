import { CryptoAdapter } from '../infrastructure/tokens/crypto.adapter';

import { AuthRegistrationService } from './auth-registration.service';
import {
  InvalidOtpError,
  OtpExpiredError,
  OtpMaxAttemptsExceededError,
  RateLimitExceededError,
} from './errors';
import { VerificationTokenService } from './verification-token.service';

import type { PinoLogger } from 'nestjs-pino';
import type { EmailVerificationConfig } from '../config/email-verification-token.config';
import type { EmailProvider } from './ports/email.provider';
import type { PasswordProvider } from './ports/password.provider';
import type { UserRepositoryPort } from './ports/user-repository.port';
import type { SecurityService } from './security.service';

describe('AuthRegistrationService & VerificationTokenService (6-digit OTP)', () => {
  const cryptoAdapter = new CryptoAdapter();

  const makeConfig = (): EmailVerificationConfig =>
    ({
      otpSecret: 'test-high-entropy-secret-value-1234567890',
      otpTtlSeconds: 600,
      otpMaxAttempts: 5,
      otpResendCooldownSeconds: 60,
      otpResendHourlyLimit: 5,
    }) as EmailVerificationConfig;

  const makeLogger = (): PinoLogger =>
    ({
      warn: jest.fn(),
      error: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    }) as unknown as PinoLogger;

  const makeSecurity = (overrides: Partial<SecurityService> = {}): SecurityService =>
    ({
      enforceVerifyEmailAccountRateLimit: jest.fn().mockResolvedValue(undefined),
      acquireVerificationOtpResendQuota: jest.fn().mockResolvedValue('allowed'),
      ...overrides,
    }) as unknown as SecurityService;

  describe('register anti-enumeration & duplicate conflict handling', () => {
    it('returns generic acknowledgement when username/email unique constraint collides', async () => {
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
        issueAndSendVerificationOtp: jest.fn(),
      } as unknown as VerificationTokenService;

      const service = new AuthRegistrationService(
        userRepo,
        cryptoAdapter,
        passwordProvider,
        verificationTokenService,
        makeSecurity(),
        makeConfig(),
        makeLogger(),
      );

      const res = await service.register({
        username: 'alice',
        email: 'alice@example.com',
        password: 'Password123',
      });

      expect(res.message).toContain('verification code');
      expect(verificationTokenService.issueAndSendVerificationOtp).not.toHaveBeenCalled();
    });

    it('equalizes bcrypt work via dummy hash when email already exists', async () => {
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
        cryptoAdapter,
        passwordProvider,
        { issueAndSendVerificationOtp: jest.fn() } as unknown as VerificationTokenService,
        makeSecurity(),
        makeConfig(),
        makeLogger(),
      );

      const res = await service.register({
        username: 'alice',
        email: 'existing@example.com',
        password: 'Password123',
      });

      expect(passwordProvider.verify).toHaveBeenCalledWith('Password123', 'dummy-hash');
      expect(res.message).toContain('verification code');
    });
  });

  describe('verifyEmail (OTP)', () => {
    it('normalizes email, enforces account rate limit, and verifies OTP', async () => {
      const security = makeSecurity();
      const verifyOtpHash = jest.fn().mockReturnValue(true);
      const userRepo = {
        verifyEmailWithOtp: jest.fn().mockImplementation(async ({ verifyHash }) => {
          const ok = verifyHash({ otpId: 'otp-1', userId: 'u-1', storedHash: 'h' });
          return ok ? { status: 'verified', userId: 'u-1', otpId: 'otp-1' } : { status: 'invalid' };
        }),
      } as unknown as UserRepositoryPort;

      const service = new AuthRegistrationService(
        userRepo,
        cryptoAdapter,
        {} as PasswordProvider,
        { verifyOtpHash } as unknown as VerificationTokenService,
        security,
        makeConfig(),
        makeLogger(),
      );

      const res = await service.verifyEmail({ email: '  Alice@Example.COM ', otp: '012345' });

      expect(security.enforceVerifyEmailAccountRateLimit).toHaveBeenCalledWith(
        cryptoAdapter.hashSha256('alice@example.com'),
      );
      expect(verifyOtpHash).toHaveBeenCalledWith('otp-1', 'u-1', '012345', 'h');
      expect(res.message).toContain('verified');
    });

    it.each([
      ['invalid', InvalidOtpError],
      ['expired', OtpExpiredError],
      ['max_attempts', OtpMaxAttemptsExceededError],
    ] as const)('maps repository status "%s" to domain error', async (status, ErrorClass) => {
      const userRepo = {
        verifyEmailWithOtp: jest.fn().mockResolvedValue({ status, userId: 'u-1', otpId: 'otp-1' }),
      } as unknown as UserRepositoryPort;

      const service = new AuthRegistrationService(
        userRepo,
        cryptoAdapter,
        {} as PasswordProvider,
        { verifyOtpHash: jest.fn() } as unknown as VerificationTokenService,
        makeSecurity(),
        makeConfig(),
        makeLogger(),
      );

      await expect(service.verifyEmail({ email: 'a@b.com', otp: '111111' })).rejects.toThrow(
        ErrorClass,
      );
    });
  });

  describe('resendVerificationEmail', () => {
    it('suppresses resend during cooldown without revealing account status', async () => {
      const issueAndSendVerificationOtp = jest.fn();
      const userRepo = {
        findActiveVerificationStatusByEmail: jest.fn().mockResolvedValue({
          userId: 'u-1',
          email: 'a@b.com',
          isVerified: false,
        }),
      } as unknown as UserRepositoryPort;

      const service = new AuthRegistrationService(
        userRepo,
        cryptoAdapter,
        {} as PasswordProvider,
        { issueAndSendVerificationOtp } as unknown as VerificationTokenService,
        makeSecurity({ acquireVerificationOtpResendQuota: jest.fn().mockResolvedValue('cooldown') }),
        makeConfig(),
        makeLogger(),
      );

      const res = await service.resendVerificationEmail({ email: 'a@b.com' });
      expect(res.message).toContain('verification code');
      expect(issueAndSendVerificationOtp).not.toHaveBeenCalled();
    });

    it('propagates RateLimitExceededError when hourly resend quota is exceeded', async () => {
      const userRepo = {
        findActiveVerificationStatusByEmail: jest.fn().mockResolvedValue({
          userId: 'u-1',
          email: 'a@b.com',
          isVerified: false,
        }),
      } as unknown as UserRepositoryPort;

      const service = new AuthRegistrationService(
        userRepo,
        cryptoAdapter,
        {} as PasswordProvider,
        { issueAndSendVerificationOtp: jest.fn() } as unknown as VerificationTokenService,
        makeSecurity({
          acquireVerificationOtpResendQuota: jest
            .fn()
            .mockRejectedValue(new RateLimitExceededError('Too many verification requests')),
        }),
        makeConfig(),
        makeLogger(),
      );

      await expect(service.resendVerificationEmail({ email: 'a@b.com' })).rejects.toThrow(
        RateLimitExceededError,
      );
    });
  });

  describe('VerificationTokenService (6-digit OTP crypto & issuance)', () => {
    it('generates exactly 6 numeric digits and preserves leading zeros', () => {
      const service = new VerificationTokenService(
        {} as UserRepositoryPort,
        cryptoAdapter,
        makeConfig(),
        {} as EmailProvider,
        { generate: () => '01950000-0000-7000-8000-000000000001' },
      );

      const samples = Array.from({ length: 200 }, () => service.generateVerificationOtp());
      for (const otp of samples) {
        expect(otp).toMatch(/^\d{6}$/);
      }
      expect(new Set(samples).size).toBeGreaterThan(150);

      const leadingZeroOtp = '000123';
      const hash = service.computeOtpHash('otp-1', 'user-1', leadingZeroOtp);
      expect(hash).not.toContain(leadingZeroOtp);
      expect(service.verifyOtpHash('otp-1', 'user-1', '000123', hash)).toBe(true);
      expect(service.verifyOtpHash('otp-1', 'user-1', '123', hash)).toBe(false);
      expect(service.verifyOtpHash('otp-1', 'user-2', '000123', hash)).toBe(false);
    });

    it('stores only HMAC hash in repository and enqueues raw OTP with otpId', async () => {
      const issueEmailVerificationOtp = jest.fn().mockResolvedValue(true);
      const enqueueVerificationEmail = jest.fn().mockResolvedValue(undefined);
      const otpId = '01950000-0000-7000-8000-000000000002';

      const service = new VerificationTokenService(
        { issueEmailVerificationOtp } as unknown as UserRepositoryPort,
        cryptoAdapter,
        makeConfig(),
        { enqueueVerificationEmail } as unknown as EmailProvider,
        { generate: () => otpId },
      );

      await service.issueAndSendVerificationOtp('user-1', 'alice@example.com');

      expect(issueEmailVerificationOtp).toHaveBeenCalledTimes(1);
      const repoArg = issueEmailVerificationOtp.mock.calls[0][0] as {
        userId: string;
        otpId: string;
        otpHash: string;
        maxAttempts: number;
      };
      expect(repoArg.userId).toBe('user-1');
      expect(repoArg.otpId).toBe(otpId);
      expect(repoArg.maxAttempts).toBe(5);
      expect(repoArg.otpHash).toMatch(/^[0-9a-f]{64}$/);

      expect(enqueueVerificationEmail).toHaveBeenCalledTimes(1);
      const [email, rawOtp, userId, enqueuedOtpId] = enqueueVerificationEmail.mock.calls[0] as [
        string,
        string,
        string,
        string,
      ];
      expect(email).toBe('alice@example.com');
      expect(rawOtp).toMatch(/^\d{6}$/);
      expect(userId).toBe('user-1');
      expect(enqueuedOtpId).toBe(otpId);
      expect(repoArg.otpHash).not.toBe(rawOtp);
      expect(service.verifyOtpHash(otpId, 'user-1', rawOtp, repoArg.otpHash)).toBe(true);
    });

    it('skips enqueueing email if repository reports user was already verified', async () => {
      const issueEmailVerificationOtp = jest.fn().mockResolvedValue(false);
      const enqueueVerificationEmail = jest.fn();

      const service = new VerificationTokenService(
        { issueEmailVerificationOtp } as unknown as UserRepositoryPort,
        cryptoAdapter,
        makeConfig(),
        { enqueueVerificationEmail } as unknown as EmailProvider,
        { generate: () => '01950000-0000-7000-8000-000000000003' },
      );

      await service.issueAndSendVerificationOtp('user-1', 'alice@example.com');

      expect(enqueueVerificationEmail).not.toHaveBeenCalled();
    });
  });
});
