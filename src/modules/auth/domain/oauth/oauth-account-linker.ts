import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type { OAuthAccountRepositoryPort } from './ports/oauth-account-repository.port';
import { OAUTH_ACCOUNT_REPOSITORY_PORT } from './ports/oauth-account-repository.port';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from '../ports/user-repository.port';
import { deriveOAuthUsername } from './utils/derive-oauth-username';
import type { OAuthAccountRecord, OAuthProvider } from './oauth.types';
import type { OutboxPort } from '../ports/outbox.port';
import { OUTBOX_PORT } from '../ports/outbox.port';
import type { UserRole } from '@/common/types/user-role.type';
import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

/**
 * OAuthAccountLinker
 *
 * Responsible ONLY for:
 * - Checking if an OAuth link already exists
 * - Checking for an existing user with the same email
 * - Auto-linking verified users
 * - Creating new OAuth users
 * - Scheduling integration events (inside transactions)
 *
 * Does NOT enforce email verification — that is the job of OAuthIdentityResolver.
 */
@Injectable()
export class OAuthAccountLinker {
  constructor(
    @Inject(OAUTH_ACCOUNT_REPOSITORY_PORT)
    private readonly oauthAccountRepository: OAuthAccountRepositoryPort,
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
    @InjectPinoLogger(OAuthAccountLinker.name) private readonly logger: PinoLogger,
  ) {}

  /**
   * Finds an existing OAuth link by provider + providerUserId.
   * Returns the linked user identity if found.
   */
  async findExistingLink(
    provider: OAuthProvider,
    providerUserId: string,
  ): Promise<{
    userId: string;
    username: string;
    email: string;
    role: 'admin' | 'moderator' | 'user';
  } | null> {
    const record = await this.oauthAccountRepository.findByProviderAndProviderUserId(
      provider,
      providerUserId,
    );
    if (!record) return null;

    const user = await this.userRepository.findActiveIdentityById(record.userId);
    return user ?? null;
  }

  /**
   * Finds an existing verified user by email for auto-linking.
   * Returns null if no user exists, or if the user is unverified.
   * The caller should throw OAuthAccountLinkingRequiredError for unverified users.
   */
  async findLinkableUserByEmail(email: string): Promise<{
    userId: string;
    username: string;
    email: string;
    isVerified: boolean;
    role: 'admin' | 'moderator' | 'user';
  } | null> {
    return this.userRepository.findActiveIdentityByEmail(email);
  }

  /**
   * Auto-links a verified OAuth account to an existing user.
   * The OAuth link + outbox event are written atomically inside the repository tx.
   */
  async autoLink(params: {
    userId: string;
    provider: OAuthProvider;
    providerUserId: string;
  }): Promise<void> {
    await this.oauthAccountRepository.linkOAuthAccountToExistingUser(params);
    this.logger.info({
      event: 'oauth_account_linked',
      userId: params.userId,
      provider: params.provider,
      providerUserId: params.providerUserId,
    });
  }

  /**
   * Creates a new user and OAuth link atomically.
   * The user + OAuth link + outbox event are written inside the repository tx.
   */
  async createUserWithLink(params: {
    provider: OAuthProvider;
    providerUserId: string;
    email: string;
  }): Promise<{
    userId: string;
    username: string;
    email: string;
    role: UserRole;
    oauthAccountId: string;
  }> {
    const username = deriveOAuthUsername(params.email, this.idGenerator.generate());
    const result = await this.oauthAccountRepository.createOAuthUserWithLink({
      ...params,
      username,
    });
    this.logger.info({
      event: 'oauth_account_created',
      userId: result.userId,
      provider: params.provider,
      username: result.username,
    });
    return result;
  }

  async listByUserId(userId: string): Promise<OAuthAccountRecord[]> {
    return this.oauthAccountRepository.findByUserId(userId);
  }

  async linkToAuthenticatedUser(params: {
    userId: string;
    provider: OAuthProvider;
    providerUserId: string;
  }): Promise<OAuthAccountRecord> {
    const existingByProvider = await this.oauthAccountRepository.findByProviderAndProviderUserId(
      params.provider,
      params.providerUserId,
    );

    if (existingByProvider) {
      if (existingByProvider.userId !== params.userId) {
        throw new ConflictException(
          'This social account is already linked to another QuizHub user',
        );
      }
      return existingByProvider;
    }

    const userAccounts = await this.oauthAccountRepository.findByUserId(params.userId);
    const sameProvider = userAccounts.find((account) => account.provider === params.provider);
    if (sameProvider) {
      return sameProvider;
    }

    const record = await this.oauthAccountRepository.linkOAuthAccountToExistingUser(params);
    this.logger.info({
      event: 'oauth_account_linked',
      userId: params.userId,
      provider: params.provider,
      providerUserId: params.providerUserId,
    });
    return record;
  }

  async unlinkFromAuthenticatedUser(params: {
    userId: string;
    provider: OAuthProvider;
  }): Promise<void> {
    const credentials = await this.userRepository.findActiveUserCredentialsById(params.userId);
    if (!credentials) {
      throw new NotFoundException('User account not found');
    }

    if (credentials.passwordHash === '__OAUTH_NO_PASSWORD__') {
      throw new BadRequestException(
        'Set a password on your account before disconnecting your only social sign-in method',
      );
    }

    const deleted = await this.oauthAccountRepository.deleteByUserIdAndProvider(params);
    if (!deleted) {
      throw new NotFoundException('Linked social account not found');
    }

    this.logger.info({
      event: 'oauth_account_unlinked',
      userId: params.userId,
      provider: params.provider,
    });
  }
}
