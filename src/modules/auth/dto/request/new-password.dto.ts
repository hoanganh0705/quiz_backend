export const EMAIL_MAX_LENGTH = 255;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 50;
export const USERNAME_REGEX = /^[a-zA-Z0-9._-]+$/;
export const USERNAME_REGEX_PATTERN = '^[a-zA-Z0-9._-]+$';
export const USERNAME_REGEX_MESSAGE =
  'Username can only contain letters, numbers, periods, underscores, and hyphens.';

export const OAUTH_ID_TOKEN_MAX_LENGTH = 8192;

export const NEW_PASSWORD_MIN = 8;
export const NEW_PASSWORD_MAX = 128;
export const NEW_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/;
export const NEW_PASSWORD_MESSAGE =
  'Password must contain at least one uppercase letter, one lowercase letter, and one number';
export const NEW_PASSWORD_MIN_MESSAGE = `Password must be at least ${NEW_PASSWORD_MIN} characters long`;
export const NEW_PASSWORD_MAX_MESSAGE = `Password must not exceed ${NEW_PASSWORD_MAX} characters`;

/**
 * Shared auth input validation constants used across auth request DTOs
 * so password, username, email, and OAuth token bounds stay synchronized.
 */
