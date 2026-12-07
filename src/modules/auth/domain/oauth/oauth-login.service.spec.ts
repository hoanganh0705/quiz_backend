import { OAuthLoginService } from './oauth-login.service';

import type { SessionRequestContext } from '../../types/auth-context.types';
import type { OAuthAccountLinker } from './oauth-account-linker';
import type { OAuthEventService } from './oauth-event.service';
import type { OAuthIdentityResolver } from './oauth-identity-resolver';
import type { OAuthSessionIssuer } from './oauth-session-issuer';

const baseContext: SessionRequestContext = {
  ipAddress: '10.0.0.1',
  userAgent: 'Mozilla/5.0',
  deviceBrowser: 'chrome',
  deviceOs: 'linux',
  deviceType: 'desktop',
};

describe('OAuthLoginService — single IP + single User rate limit & sessionId propagation', () => {
  it('enforces IP rate limit once and user rate limit once for an existing OAuth user', async () => {
    const identityResolver = {
      enforceIpRateLimit: jest.fn().mockResolvedValue(undefined),
      enforceUserRateLimit: jest.fn().mockResolvedValue(undefined),
      resolve: jest.fn().mockResolvedValue({
        providerUserId: 'google-sub-1',
        email: 'alice@example.com',
        emailVerified: true,
      }),
    } as unknown as OAuthIdentityResolver;

    const accountLinker = {
      findExistingLink: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        role: 'user',
      }),
    } as unknown as OAuthAccountLinker;

    const sessionIssuer = {
      issue: jest.fn().mockResolvedValue({
        userId: 'user-1',
        username: 'alice',
        email: 'alice@example.com',
        accessToken: 'acc',
        refreshToken: 'ref',
        sessionId: 'sess-oauth-1',
      }),
    } as unknown as OAuthSessionIssuer;

    const events = {
      publishLoginSuccess: jest.fn(),
      scheduleLoginIntegrationEvent: jest.fn().mockResolvedValue(undefined),
      emitLoginFailed: jest.fn().mockResolvedValue(undefined),
    } as unknown as OAuthEventService;

    const service = new OAuthLoginService(identityResolver, accountLinker, sessionIssuer, events);

    await service.login({ provider: 'google', authentication: { idToken: 'tok' } }, baseContext);

    expect(identityResolver.enforceIpRateLimit).toHaveBeenCalledTimes(1);
    expect(identityResolver.enforceUserRateLimit).toHaveBeenCalledTimes(1);
    expect(identityResolver.enforceUserRateLimit).toHaveBeenCalledWith('user-1');
    expect(events.scheduleLoginIntegrationEvent).toHaveBeenCalledWith(
      'user-1',
      'google',
      'sess-oauth-1',
    );
  });
});
