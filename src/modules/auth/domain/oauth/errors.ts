import { AuthDomainError } from '../errors/auth-domain.errors';

/**
 * Thrown when the provider token (ID token, access token, auth code) fails
 * signature, expiry, audience, or issuer validation.
 * 401 Unauthorized.
 */
export class InvalidOAuthTokenError extends AuthDomainError {
  readonly code = 'AUTH_OAUTH_INVALID_TOKEN';
  constructor(message = 'Invalid or expired OAuth credentials') {
    super(message);
  }
}

/**
 * Thrown when an existing (non-OAuth) account is found for the email but
 * is unverified. Requires explicit confirmation before linking.
 * 409 Conflict.
 */
export class OAuthAccountLinkingRequiredError extends AuthDomainError {
  readonly code = 'AUTH_OAUTH_LINKING_REQUIRED';
  constructor() {
    super(
      'Account linking requires explicit confirmation because the existing account is not verified.',
    );
  }
}

/**
 * Thrown when attempting to link an OAuth account that is already linked
 * to another user, or when the current user already has a different account
 * linked for the same provider.
 * 409 Conflict.
 */
export class OAuthAccountAlreadyLinkedError extends AuthDomainError {
  readonly code = 'AUTH_OAUTH_ACCOUNT_ALREADY_LINKED';
  constructor(message = 'This social account is already linked to another QuizHub user') {
    super(message);
  }
}

/**
 * Thrown when attempting to unlink a social provider that is not linked
 * to the authenticated user.
 * 404 Not Found.
 */
export class OAuthAccountNotFoundError extends AuthDomainError {
  readonly code = 'AUTH_OAUTH_ACCOUNT_NOT_FOUND';
  constructor(message = 'Linked social account not found') {
    super(message);
  }
}

/**
 * Thrown when an OAuth-only user attempts to disconnect their only social
 * sign-in method without first configuring a password.
 * 400 Bad Request.
 */
export class OAuthUnlinkPasswordRequiredError extends AuthDomainError {
  readonly code = 'AUTH_OAUTH_UNLINK_PASSWORD_REQUIRED';
  constructor(
    message = 'Set a password on your account before disconnecting your only social sign-in method',
  ) {
    super(message);
  }
}
