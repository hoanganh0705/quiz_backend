import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { ID_GENERATOR, type IdGeneratorPort } from '@/common/utils/id-generator';

import { UserNotFoundError } from '../errors';
import { AUTH_USER_REPOSITORY_PORT, type UserRepositoryPort } from '../ports/user-repository.port';

import {
  OAuthAccountAlreadyLinkedError,
  OAuthAccountNotFoundError,
  OAuthUnlinkPasswordRequiredError,
} from './errors';
import { OAUTH_NO_PASSWORD_HASH } from './oauth.constants';
import {
  OAUTH_ACCOUNT_REPOSITORY_PORT,
  type OAuthAccountRepositoryPort,
} from './ports/oauth-account-repository.port';
import { deriveOAuthUsername } from './utils/derive-oauth-username';

import type { UserRole } from '@/common/types/user-role.type';
import type { OAuthAccountRecord, OAuthProvider } from './oauth.types';

/**
 * OAuthAccountLinker
 *
 * Responsible ONLY for:
 * - Checking if an OAuth link already exists
 * - Checking for an existing user with the same email
 * - Auto-linking verified users
 * - Creating new OAuth users
 * - Linking/unlinking OAuth providers for authenticated users
 */
@Injectable()
export class OAuthAccountLinker {
  constructor(
    @Inject(OAUTH_ACCOUNT_REPOSITORY_PORT)
    private readonly oauthAccountRepository: OAuthAccountRepositoryPort,
    @Inject(AUTH_USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(ID_GENERATOR) private readonly idGenerator: IdGeneratorPort,
    @InjectPinoLogger(OAuthAccountLinker.name) private readonly logger: PinoLogger,
  ) {}

  async findExistingLink(
    provider: OAuthProvider,
    providerUserId: string,
  ): Promise<{
    userId: string;
    username: string;
    email: string;
    role: UserRole;
  } | null> {
    const record = await this.oauthAccountRepository.findByProviderAndProviderUserId(
      provider,
      providerUserId,
    );
    if (!record) return null;

    const user = await this.userRepository.findActiveIdentityById(record.userId);
    return user ?? null;
  }

  async findLinkableUserByEmail(email: string): Promise<{
    userId: string;
    username: string;
    email: string;
    isVerified: boolean;
    role: UserRole;
  } | null> {
    return this.userRepository.findActiveIdentityByEmail(email);
  }

  async autoLink(params: {
    userId: string;
    provider: OAuthProvider;
    providerUserId: string;
  }): Promise<void> {
    await this.oauthAccountRepository.linkOAuthAccountToExistingUser(params);
  }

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
    const userId = this.idGenerator.generate();
    const username = deriveOAuthUsername(params.email, userId);
    return this.oauthAccountRepository.createOAuthUserWithLink({
      ...params,
      userId,
      username,
    });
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
        throw new OAuthAccountAlreadyLinkedError(
          'This social account is already linked to another QuizHub user',
        );
      }
      return existingByProvider;
    }

    const userAccounts = await this.oauthAccountRepository.findByUserId(params.userId);
    const sameProvider = userAccounts.find((account) => account.provider === params.provider);
    if (sameProvider) {
      if (sameProvider.providerUserId !== params.providerUserId) {
        throw new OAuthAccountAlreadyLinkedError(
          'A different account for this social provider is already linked to your profile',
        );
      }
      return sameProvider;
    }

    return this.oauthAccountRepository.linkOAuthAccountToExistingUser(params);
  }

  async unlinkFromAuthenticatedUser(params: {
    userId: string;
    provider: OAuthProvider;
  }): Promise<void> {
    const credentials = await this.userRepository.findActiveUserCredentialsById(params.userId);
    if (!credentials) {
      throw new UserNotFoundError('User account not found');
    }

    if (credentials.passwordHash === OAUTH_NO_PASSWORD_HASH) {
      throw new OAuthUnlinkPasswordRequiredError();
    }

    const deleted = await this.oauthAccountRepository.deleteByUserIdAndProvider(params);
    if (!deleted) {
      throw new OAuthAccountNotFoundError();
    }

    this.logger.info({
      event: 'oauth_account_unlinked',
      userId: params.userId,
      provider: params.provider,
    });
  }
}
