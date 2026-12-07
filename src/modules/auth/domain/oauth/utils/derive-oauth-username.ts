/**
 * Derives a single, deterministic OAuth username from email + userId.
 *
 * Format: {localPart}_{last8HexId}
 *   e.g. "john_a1b2c3d4"
 *
 * Uses the trailing 8 hex characters of the UUIDv7 (drawn from the 62-bit
 * cryptographic random `rand_b` segment rather than the leading 48-bit
 * millisecond timestamp prefix, which stays constant across a 65.5-second
 * window for the first 8 hex characters).
 *
 * If the local part is empty (edge case: "@domain.com"), falls back to "user_{id}".
 * Local part is sanitized: lowercase, alphanumeric + underscore only, max 22 chars.
 */
export function deriveOAuthUsername(email: string, preGeneratedUserId: string): string {
  const local =
    email
      .split('@')[0]
      ?.toLowerCase()
      .replace(/[^a-z0-9_]/g, '') ?? '';
  const compactId = preGeneratedUserId.replace(/-/g, '').slice(-8);

  const base = local.slice(0, 22); // leave room for _ + 8 hex chars
  const suffix = `${base}_${compactId}`;

  return base.length > 0 ? suffix : `user_${compactId}`;
}
