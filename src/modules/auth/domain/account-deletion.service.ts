import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DeletionFailedError, InvalidCredentialsError } from './errors';
import { PASSWORD_PROVIDER, type PasswordProvider } from './ports/password.provider';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { SessionService } from './session.service';

import type { AccountDeletionResult } from '../types/auth-result.types';

const ACCOUNT_DELETION_SUCCESS_MESSAGE =
  'Account deleted successfully. All sessions have been terminated.';

@Injectable()
export class AccountDeletionService {
  constructor(
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(PASSWORD_PROVIDER)
    private readonly passwordProvider: PasswordProvider,
    private readonly sessionService: SessionService,
    @InjectPinoLogger(AccountDeletionService.name) private readonly logger: PinoLogger,
  ) {}

  async deleteAccountWithCredentialVerification(
    userId: string,
    password: string,
    ipAddress?: string,
  ): Promise<AccountDeletionResult> {
    const credentials = await this.userRepository.findActiveUserCredentialsById(userId);
    if (!credentials) {
      throw new InvalidCredentialsError();
    }

    const valid = await this.passwordProvider.verify(password, credentials.passwordHash);
    if (!valid) {
      this.logger.warn({ event: 'auth_account_deletion_invalid_password', userId });
      throw new InvalidCredentialsError();
    }

    const nowIso = new Date().toISOString();

    let revokedSessions: Awaited<
      ReturnType<UserRepositoryPort['deleteAccountAndRevokeSessions']>
    >['revokedSessions'];

    try {
      const result = await this.userRepository.deleteAccountAndRevokeSessions({
        userId,
        nowIso,
        eventPayload: { eventType: 'account_deleted', userId, timestamp: nowIso, ipAddress },
      });
      revokedSessions = result.revokedSessions;
    } catch (error) {
      if (error instanceof DeletionFailedError) {
        this.logger.warn({ event: 'auth_account_deletion_failed', userId });
        throw error;
      }
      this.logger.error({
        event: 'auth_account_deletion_atomic_operation_failed',
        userId,
        message: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    }

    await this.sessionService.notifyAllUserSessionsRevoked(
      userId,
      revokedSessions,
      'account_deleted',
    );

    this.logger.info({ event: 'auth_account_deleted', userId });

    return { message: ACCOUNT_DELETION_SUCCESS_MESSAGE };
  }
}
