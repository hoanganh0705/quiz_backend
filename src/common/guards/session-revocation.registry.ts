import { Injectable } from '@nestjs/common';

export type SessionRevocationChecker = (
  sessionId: string,
  userId?: string,
  tokenIssuedAtSeconds?: number,
) => boolean;

/**
 * Lightweight global bridge between `CommonModule`'s `JwtGuard` and
 * `AuthModule`'s `SessionService` deny-list.
 *
 * Avoids any circular module dependency between `CommonModule` and
 * `AuthModule` while allowing `JwtGuard` to reject revoked sessions
 * in O(1) memory time on every HTTP request.
 */
@Injectable()
export class SessionRevocationRegistry {
  private checker: SessionRevocationChecker | null = null;

  register(checker: SessionRevocationChecker): void {
    this.checker = checker;
  }

  unregister(checker: SessionRevocationChecker): void {
    if (this.checker === checker) {
      this.checker = null;
    }
  }

  isSessionRevoked(sessionId: string, userId?: string, tokenIssuedAtSeconds?: number): boolean {
    return this.checker ? this.checker(sessionId, userId, tokenIssuedAtSeconds) : false;
  }
}
