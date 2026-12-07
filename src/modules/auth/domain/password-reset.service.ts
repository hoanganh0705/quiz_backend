import { randomBytes } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { PasswordResetConfig } from '../config/password-reset-token.config';
import { SecurityConfig } from '../config/security.config';

import { InvalidTokenError, PasswordReuseError } from './errors';
import { CRYPTO_PROVIDER, type CryptoProvider } from './ports/crypto.provider';
import { EMAIL_PROVIDER, type EmailProvider } from './ports/email.provider';
import { PASSWORD_PROVIDER, type PasswordProvider } from './ports/password.provider';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { SessionService } from './session.service';
import { normalizeEmail } from './utils/normalization.utils';

const PASSWORD_RESET_SUCCESS_MESSAGE =
  'Password has been reset successfully. Please log in with your new password.';

@Injectable()
export class PasswordResetService {
  private static readonly GENERIC_MESSAGE =
    'If the account exists, a password reset email has been sent.';

  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(CRYPTO_PROVIDER)
    private readonly cryptoService: CryptoProvider,
    @Inject(PASSWORD_PROVIDER)
    private readonly passwordProvider: PasswordProvider,
    private readonly passwordResetConfig: PasswordResetConfig,
    private readonly securityConfig: SecurityConfig,
    private readonly sessionService: SessionService,
    @Inject(EMAIL_PROVIDER)
    private readonly emailService: EmailProvider,
    @InjectPinoLogger(PasswordResetService.name) private readonly logger: PinoLogger,
  ) {}

  private generateResetToken(): string {
    return randomBytes(32).toString('hex');
  }

  private getResetExpiryIso(): string {
    return new Date(Date.now() + this.passwordResetConfig.tokenTtlSeconds * 1_000).toISOString();
  }

  private async hasPasswordBeenReused(userId: string, newPassword: string): Promise<boolean> {
    const credentials = await this.userRepository.findActiveUserCredentialsById(userId);
    if (
      credentials &&
      (await this.passwordProvider.verify(newPassword, credentials.passwordHash))
    ) {
      return true;
    }

    const historyHashes = await this.userRepository.getRecentPasswordHashes(
      userId,
      this.securityConfig.maxPasswordHistorySize,
    );

    for (const historicalHash of historyHashes) {
      if (await this.passwordProvider.verify(newPassword, historicalHash)) {
        return true;
      }
    }

    return false;
  }

  async requestPasswordReset(email: string, ipAddress?: string): Promise<{ message: string }> {
    const normalizedEmail = normalizeEmail(email);
    const user = await this.userRepository.findActiveVerificationStatusByEmail(normalizedEmail);

    if (!user) {
      this.logger.info({
        event: 'auth_password_reset_requested_unknown_email',
      });
      return { message: PasswordResetService.GENERIC_MESSAGE };
    }

    const token = this.generateResetToken();
    const tokenHash = this.cryptoService.hashSha256(token);
    const expiresAt = this.getResetExpiryIso();

    await this.userRepository.createPasswordResetToken(user.userId, tokenHash, expiresAt);

    this.logger.info({
      event: 'auth.password_reset.requested',
      eventType: 'password_reset_requested',
      userId: user.userId,
      ipAddress,
      resetRequestedAt: new Date().toISOString(),
    });

    try {
      await this.emailService.enqueuePasswordResetEmail(normalizedEmail, token, user.userId);
    } catch (error) {
      this.logger.error({
        event: 'auth_password_reset_email_enqueue_failed',
        userId: user.userId,
        message: error instanceof Error ? error.message : 'Unknown error',
      });
    }

    return { message: PasswordResetService.GENERIC_MESSAGE };
  }

  async resetPassword(
    token: string,
    newPassword: string,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const tokenHash = this.cryptoService.hashSha256(token);
    const nowIso = new Date().toISOString();

    // Idempotency guard: check token state before spending CPU on bcrypt.
    const existing = await this.userRepository.findActivePasswordResetTokenByHash(
      tokenHash,
      nowIso,
    );
    if (!existing) {
      this.logger.warn({ event: 'auth_password_reset_idempotent_replay' });
      throw new InvalidTokenError('Invalid or expired password reset token');
    }

    if (await this.hasPasswordBeenReused(existing.userId, newPassword)) {
      this.logger.warn({
        event: 'auth_password_reset_reuse_detected',
        userId: existing.userId,
      });
      throw new PasswordReuseError();
    }

    let userId: string;
    let revokedSessions: Awaited<
      ReturnType<UserRepositoryPort['consumePasswordResetTokenAndResetPassword']>
    >['revokedSessions'];

    try {
      const passwordHash = await this.passwordProvider.hash(newPassword);

      const result = await this.userRepository.consumePasswordResetTokenAndResetPassword({
        tokenHash,
        passwordHash,
        nowIso,
        maxHistorySize: this.securityConfig.maxPasswordHistorySize,
        eventPayload: {
          eventType: 'password_reset_completed',
          userId: existing.userId,
          passwordResetTokenId: existing.passwordResetTokenId,
          timestamp: nowIso,
          ipAddress,
        },
      });
      userId = result.userId;
      revokedSessions = result.revokedSessions;
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        this.logger.warn({ event: 'auth_password_reset_concurrent_consumption' });
        throw error;
      }
      this.logger.error({
        event: 'auth_password_reset_atomic_operation_failed',
        message: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }

    await this.sessionService.notifyAllUserSessionsRevoked(
      userId,
      revokedSessions,
      'password_reset_completed',
    );

    this.logger.info({ event: 'auth.password_reset.completed', userId });

    return {
      message: PASSWORD_RESET_SUCCESS_MESSAGE,
    };
  }
}
