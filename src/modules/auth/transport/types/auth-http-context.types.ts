import type { SessionRequestContext } from '../../types/auth-context.types';

/**
 * Snapshot of the per-request cookie instructions. Produced exactly
 * once at the end of the auth flow and consumed by the
 * `RefreshTokenInterceptor` to mutate the response. Marking every
 * field `readonly` (and the object itself `Readonly<...>`) prevents
 * downstream interceptors from mutating the snapshot between
 * controller completion and response commit, which would otherwise
 * be a silent bug: e.g. a 401 produced by an exception filter could
 * accidentally clear the cookie set by a successful refresh path
 * if the snapshot were shared by reference.
 */
export type AuthCookieInstructions = {
  readonly refreshToken?: string;
  readonly clearRefreshToken?: boolean;
  readonly rememberMe?: boolean;
};

/**
 * Per-request context built by `RequestContextInterceptor` and exposed to auth
 * controller handlers. The mutators (`setRefreshToken`, `clearRefreshToken`)
 * update an internal closure state while `getCookieInstructions()` returns a
 * fresh `Readonly<AuthCookieInstructions>` snapshot.
 */
export type AuthRequestContext = {
  session: SessionRequestContext;
  setRefreshToken: (token: string, rememberMe?: boolean) => void;
  clearRefreshToken: () => void;
  getCookieInstructions: () => Readonly<AuthCookieInstructions>;
};
