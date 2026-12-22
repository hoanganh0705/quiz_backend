import { randomInt } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import { EmailVerificationConfig } from '../config/email-verification-token.config';

import { CRYPTO_PROVIDER, type CryptoProvider } from './ports/crypto.provider';
import { EMAIL_PROVIDER, type EmailProvider } from './ports/email.provider';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';

@Injectable()
export class VerificationTokenService {
  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(CRYPTO_PROVIDER)
    private readonly cryptoService: CryptoProvider,
    private readonly emailVerificationConfig: EmailVerificationConfig,
    @Inject(EMAIL_PROVIDER)
    private readonly emailService: EmailProvider,
    @Inject(ID_GENERATOR)
    private readonly idGenerator: IdGeneratorPort,
  ) {}

  generateVerificationOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  computeOtpHash(otpId: string, userId: string, otp: string): string {
    return this.cryptoService.hmacSha256(
      `${otpId}:${userId}:${otp}`,
      this.emailVerificationConfig.otpSecret,
    );
  }

  verifyOtpHash(otpId: string, userId: string, otp: string, storedHash: string): boolean {
    const expectedHash = this.computeOtpHash(otpId, userId, otp);
    return this.cryptoService.timingSafeEqualHex(storedHash, expectedHash);
  }

  private getVerificationExpiryIso(): string {
    return new Date(Date.now() + this.emailVerificationConfig.otpTtlSeconds * 1_000).toISOString();
  }

  async issueAndSendVerificationOtp(userId: string, email: string): Promise<void> {
    const otpId = this.idGenerator.generate();
    const rawOtp = this.generateVerificationOtp();
    const otpHash = this.computeOtpHash(otpId, userId, rawOtp);
    const nowIso = new Date().toISOString();
    const expiresAtIso = this.getVerificationExpiryIso();

    const issued = await this.userRepository.issueEmailVerificationOtp({
      userId,
      otpId,
      otpHash,
      expiresAtIso,
      maxAttempts: this.emailVerificationConfig.otpMaxAttempts,
      nowIso,
    });

    if (!issued) {
      return;
    }

    await this.emailService.enqueueVerificationEmail(email, rawOtp, userId, otpId);
  }
}
