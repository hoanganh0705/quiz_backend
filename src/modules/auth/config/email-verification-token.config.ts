import { Inject, Injectable } from '@nestjs/common';

import { emailVerificationConfig } from '@/core/config';

import type { EmailVerificationConfig as CoreEmailVerificationConfig } from '@/core/config';

/**
 * Auth-domain wrapper around the core email verification typed config.
 * Preserves the @Injectable() surface consumed by VerificationTokenService and AuthRegistrationService.
 */
@Injectable()
export class EmailVerificationConfig {
  constructor(
    @Inject(emailVerificationConfig.KEY)
    private readonly config: CoreEmailVerificationConfig,
  ) {}

  get otpSecret(): string {
    return this.config.otpSecret;
  }

  get otpTtlSeconds(): number {
    return this.config.otpTtlSeconds;
  }

  get otpMaxAttempts(): number {
    return this.config.otpMaxAttempts;
  }

  get otpResendCooldownSeconds(): number {
    return this.config.otpResendCooldownSeconds;
  }

  get otpResendHourlyLimit(): number {
    return this.config.otpResendHourlyLimit;
  }
}
