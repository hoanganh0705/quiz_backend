/**
 * Sentinel stored in `users.password_hash` for accounts created via OAuth
 * without a local password. Centralized here so repository writes and domain
 * guards stay synchronized.
 */
export const OAUTH_NO_PASSWORD_HASH = '__OAUTH_NO_PASSWORD__';
