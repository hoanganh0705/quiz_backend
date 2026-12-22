import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { EmailVerificationConfig } from '../config/email-verification-token.config';

import { InvalidOtpError, OtpExpiredError, OtpMaxAttemptsExceededError } from './errors';
import { CRYPTO_PROVIDER, type CryptoProvider } from './ports/crypto.provider';
import { PASSWORD_PROVIDER, type PasswordProvider } from './ports/password.provider';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { SecurityService } from './security.service';
import { normalizeEmail, normalizeUsername } from './utils/normalization.utils';
import { VerificationTokenService } from './verification-token.service';

import type { RegisterResult, VerifyEmailResult } from '../types/auth-result.types';
import type {
  RegisterCommand,
  ResendVerificationEmailCommand,
  VerifyEmailCommand,
} from './types/auth-commands';

@Injectable()
export class AuthRegistrationService {
  private static readonly RESEND_VERIFICATION_GENERIC_MESSAGE =
    'If this email exists and is not verified, a new verification code has been sent.';
  private static readonly REGISTER_GENERIC_MESSAGE =
    'If your registration can be completed, a verification code will be sent to your email.';

  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(CRYPTO_PROVIDER)
    private readonly cryptoService: CryptoProvider,
    @Inject(PASSWORD_PROVIDER)
    private readonly passwordProvider: PasswordProvider,
    private readonly verificationTokenService: VerificationTokenService,
    private readonly securityService: SecurityService,
    private readonly emailVerificationConfig: EmailVerificationConfig,
    @InjectPinoLogger(AuthRegistrationService.name) private readonly logger: PinoLogger,
  ) {}

  async register(registerCommand: RegisterCommand): Promise<RegisterResult> {
    const normalizedEmail = normalizeEmail(registerCommand.email);
    const normalizedUsername = normalizeUsername(registerCommand.username);

    const existingUser: { userId: string; email: string; isVerified: boolean } | null =
      await this.userRepository.findActiveVerificationStatusByEmail(normalizedEmail);

    if (existingUser) {
      // Equalize bcrypt work on existing accounts to avoid timing-based email enumeration.
      await this.passwordProvider.verify(
        registerCommand.password,
        this.passwordProvider.getDummyHash(),
      );

      if (!existingUser.isVerified) {
        try {
          const quota = await this.securityService.acquireVerificationOtpResendQuota(
            existingUser.userId,
            this.emailVerificationConfig.otpResendCooldownSeconds,
            this.emailVerificationConfig.otpResendHourlyLimit,
          );
          if (quota === 'allowed') {
            await this.verificationTokenService.issueAndSendVerificationOtp(
              existingUser.userId,
              existingUser.email,
            );
          }
        } catch (error) {
          this.logger.error({
            event: 'auth_register_existing_unverified_enqueue_failed',
            userId: existingUser.userId,
            message: error instanceof Error ? error.message : 'Unknown enqueue error',
          });
        }
      }

      return {
        message: AuthRegistrationService.REGISTER_GENERIC_MESSAGE,
      };
    }

    const passwordHash = await this.passwordProvider.hash(registerCommand.password);
    const nowIso = new Date().toISOString();

    const createdUser = await this.userRepository.createUserWithPasswordHistory({
      email: normalizedEmail,
      username: normalizedUsername,
      passwordHash,
      nowIso,
    });

    if (!createdUser) {
      this.logger.warn({ event: 'auth_register_duplicate_constraint' });
      return { message: AuthRegistrationService.REGISTER_GENERIC_MESSAGE };
    }

    try {
      await this.verificationTokenService.issueAndSendVerificationOtp(
        createdUser.userId,
        createdUser.email,
      );
    } catch (error) {
      this.logger.error({
        event: 'auth_register_verification_enqueue_failed',
        userId: createdUser.userId,
        message: error instanceof Error ? error.message : 'Unknown enqueue error',
      });
    }

    return {
      message: AuthRegistrationService.REGISTER_GENERIC_MESSAGE,
    };
  }

  async verifyEmail(command: VerifyEmailCommand): Promise<VerifyEmailResult> {
    const normalizedEmail = normalizeEmail(command.email);
    const emailHash = this.cryptoService.hashSha256(normalizedEmail);
    await this.securityService.enforceVerifyEmailAccountRateLimit(emailHash);

    const nowIso = new Date().toISOString();
    const outcome = await this.userRepository.verifyEmailWithOtp({
      email: normalizedEmail,
      nowIso,
      verifyHash: ({ otpId, userId, storedHash }) =>
        this.verificationTokenService.verifyOtpHash(otpId, userId, command.otp, storedHash),
    });

    switch (outcome.status) {
      case 'verified':
        this.logger.info({
          event: 'auth_email_verified',
          userId: outcome.userId,
          otpId: outcome.otpId,
        });
        return {
          message: 'Email verified successfully. You can now sign in.',
        };
      case 'expired':
        this.logger.warn({
          event: 'auth_email_verification_otp_expired',
          userId: outcome.userId,
          otpId: outcome.otpId,
        });
        throw new OtpExpiredError();
      case 'max_attempts':
        this.logger.warn({
          event: 'auth_email_verification_otp_max_attempts',
          userId: outcome.userId,
          otpId: outcome.otpId,
        });
        throw new OtpMaxAttemptsExceededError();
      case 'invalid':
        this.logger.warn({
          event: 'auth_email_verification_otp_invalid',
          userId: outcome.userId,
          otpId: outcome.otpId,
        });
        throw new InvalidOtpError();
    }
  }

  async resendVerificationEmail(
    command: ResendVerificationEmailCommand,
  ): Promise<VerifyEmailResult> {
    const normalizedEmail = normalizeEmail(command.email);
    const foundUser: { userId: string; email: string; isVerified: boolean } | null =
      await this.userRepository.findActiveVerificationStatusByEmail(normalizedEmail);

    if (!foundUser || foundUser.isVerified) {
      return {
        message: AuthRegistrationService.RESEND_VERIFICATION_GENERIC_MESSAGE,
      };
    }

    const quota = await this.securityService.acquireVerificationOtpResendQuota(
      foundUser.userId,
      this.emailVerificationConfig.otpResendCooldownSeconds,
      this.emailVerificationConfig.otpResendHourlyLimit,
    );

    if (quota === 'cooldown') {
      return {
        message: AuthRegistrationService.RESEND_VERIFICATION_GENERIC_MESSAGE,
      };
    }

    try {
      await this.verificationTokenService.issueAndSendVerificationOtp(
        foundUser.userId,
        foundUser.email,
      );
    } catch (error) {
      this.logger.error({
        event: 'auth_resend_verification_email_enqueue_failed',
        userId: foundUser.userId,
        message: error instanceof Error ? error.message : 'Unknown enqueue error',
      });
    }

    return {
      message: AuthRegistrationService.RESEND_VERIFICATION_GENERIC_MESSAGE,
    };
  }
}
