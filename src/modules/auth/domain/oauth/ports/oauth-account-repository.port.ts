import type { OAuthAccountRecord, OAuthProvider } from '../oauth.types';
import type { UserRole } from '@/common/types/user-role.type';

/**
 * Port for OAuth account persistence.
 * All multi-write operations own the transaction boundary.
 */
export interface OAuthAccountRepositoryPort {
  /**
   * Finds an existing OAuth link by provider and provider-assigned user ID.
   */
  findByProviderAndProviderUserId(
    provider: OAuthProvider,
    providerUserId: string,
  ): Promise<OAuthAccountRecord | null>;

  /**
   * Creates a new user and OAuth account link atomically.
   *
   * The repository generates a deterministic userId before any inserts,
   * derives username candidates from that ID, and uses the same ID for
   * both the `users` and `oauth_accounts` rows.
   *
   * Writes `oauth_account_created` to the outbox inside the same transaction.
   */
  createOAuthUserWithLink(params: {
    userId?: string;
    provider: OAuthProvider;
    providerUserId: string;
    email: string;
    username: string;
  }): Promise<{
    userId: string;
    username: string;
    email: string;
    role: UserRole;
    oauthAccountId: string;
  }>;

  /**
   * Links an existing verified user to a new OAuth provider.
   *
   * Must ONLY be called for users whose `isVerified === true`.
   * The domain service is responsible for enforcing this precondition.
   *
   * Writes `oauth_account_linked` to the outbox inside the same transaction.
   */
  linkOAuthAccountToExistingUser(params: {
    userId: string;
    provider: OAuthProvider;
    providerUserId: string;
  }): Promise<OAuthAccountRecord>;

  /**
   * Lists all linked OAuth accounts for a user.
   */
  findByUserId(userId: string): Promise<OAuthAccountRecord[]>;

  /**
   * Unlinks an OAuth account from a user atomically and schedules an outbox event.
   */
  deleteByUserIdAndProvider(params: { userId: string; provider: OAuthProvider }): Promise<boolean>;
}

export const OAUTH_ACCOUNT_REPOSITORY_PORT = Symbol('OAUTH_ACCOUNT_REPOSITORY_PORT');
