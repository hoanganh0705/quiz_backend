import { ForbiddenException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { JwtService } from '@nestjs/jwt';
import type { PinoLogger } from 'nestjs-pino';

import { PermissionsGuard } from '@/common/authorization/guards/permissions.guard';
import { Permission } from '@/common/authorization/permissions';
import { IS_PUBLIC_KEY } from '@/common/decorators/public.decorator';
import { PERMISSIONS_KEY } from '@/common/authorization/decorators/permissions.decorator';
import type { JwtConfig } from '@/core/config';

import { JwtGuard } from './jwt.guard';
import type { SessionRevocationRegistry } from './session-revocation.registry';

function makeHttpContext(request: Record<string, unknown>, type: 'http' | 'ws' = 'http'): ExecutionContext {
  return {
    getType: () => type,
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('JwtGuard (Priority 1 — Authentication & Session Revocation)', () => {
  const jwtCfg: JwtConfig = {
    accessSecret: 'access-secret',
    refreshSecret: 'refresh-secret',
    accessExpiresIn: '15m',
    refreshExpiresIn: '7d',
    accessExpiresInSeconds: 900,
    refreshExpiresInSeconds: 604800,
    issuer: 'quizhub',
    audience: 'quizhub-api',
  };

  const makeReflector = (isPublic = false): Reflector =>
    ({
      getAllAndOverride: jest.fn((key: string) => (key === IS_PUBLIC_KEY ? isPublic : undefined)),
    }) as unknown as Reflector;

  it('rejects missing or malformed Authorization headers on protected routes', async () => {
    const jwtService = { verifyAsync: jest.fn() } as unknown as JwtService;
    const guard = new JwtGuard(jwtService, jwtCfg, makeReflector(false));

    await expect(guard.canActivate(makeHttpContext({ headers: {} }))).rejects.toThrow(
      UnauthorizedException,
    );
    await expect(
      guard.canActivate(makeHttpContext({ headers: { authorization: 'Basic abc' } })),
    ).rejects.toThrow(UnauthorizedException);
    expect(jwtService.verifyAsync).not.toHaveBeenCalled();
  });

  it('rejects expired/invalid tokens and tokens with invalid role claims', async () => {
    const jwtService = {
      verifyAsync: jest
        .fn()
        .mockRejectedValueOnce(new Error('jwt expired'))
        .mockResolvedValueOnce({ sub: 'u-1', role: 'superadmin_fake' }),
    } as unknown as JwtService;
    const guard = new JwtGuard(jwtService, jwtCfg, makeReflector(false));

    await expect(
      guard.canActivate(makeHttpContext({ headers: { authorization: 'Bearer bad.tok' } })),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      guard.canActivate(makeHttpContext({ headers: { authorization: 'Bearer forged.role' } })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects access tokens belonging to a revoked session', async () => {
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: 'u-1',
        role: 'user',
        sessionId: 'sess-revoked',
        iat: 1000,
      }),
    } as unknown as JwtService;
    const revocationRegistry = {
      isSessionRevoked: jest.fn().mockReturnValue(true),
    } as unknown as SessionRevocationRegistry;
    const guard = new JwtGuard(jwtService, jwtCfg, makeReflector(false), revocationRegistry);

    await expect(
      guard.canActivate(makeHttpContext({ headers: { authorization: 'Bearer valid.tok' } })),
    ).rejects.toThrow(UnauthorizedException);
    expect(revocationRegistry.isSessionRevoked).toHaveBeenCalledWith('sess-revoked', 'u-1', 1000);
  });

  it('attaches verified payload on valid token and allows @Public() routes even with bad token', async () => {
    const payload = { sub: 'u-1', role: 'admin', sessionId: 'sess-ok', iat: 2000 };
    const jwtService = {
      verifyAsync: jest
        .fn()
        .mockResolvedValueOnce(payload)
        .mockRejectedValueOnce(new Error('invalid')),
    } as unknown as JwtService;
    const revocationRegistry = {
      isSessionRevoked: jest.fn().mockReturnValue(false),
    } as unknown as SessionRevocationRegistry;

    const protectedGuard = new JwtGuard(jwtService, jwtCfg, makeReflector(false), revocationRegistry);
    const req: Record<string, unknown> = { headers: { authorization: 'Bearer good.tok' } };
    await expect(protectedGuard.canActivate(makeHttpContext(req))).resolves.toBe(true);
    expect(req.user).toEqual(payload);

    const publicGuard = new JwtGuard(jwtService, jwtCfg, makeReflector(true), revocationRegistry);
    const pubReq: Record<string, unknown> = { headers: { authorization: 'Bearer bad.tok' } };
    await expect(publicGuard.canActivate(makeHttpContext(pubReq))).resolves.toBe(true);
    expect(pubReq.user).toBeUndefined();
  });
});

describe('PermissionsGuard (Priority 1 — RBAC Authorization)', () => {
  const logger = { warn: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as PinoLogger;

  const makeReflector = (opts: { isPublic?: boolean; permissions?: Permission[] }): Reflector =>
    ({
      getAllAndOverride: jest.fn((key: string) => {
        if (key === IS_PUBLIC_KEY) return opts.isPublic ?? false;
        if (key === PERMISSIONS_KEY) return opts.permissions;
        return undefined;
      }),
    }) as unknown as Reflector;

  it('denies standard users attempting to access admin-only permissions', () => {
    const guard = new PermissionsGuard(
      makeReflector({ permissions: [Permission.RANKING_ADMIN] }),
      logger,
    );

    expect(() =>
      guard.canActivate(makeHttpContext({ user: { sub: 'u-1', role: 'user' } })),
    ).toThrow(ForbiddenException);
  });

  it('allows admin users holding the required permission', () => {
    const guard = new PermissionsGuard(
      makeReflector({ permissions: [Permission.RANKING_ADMIN] }),
      logger,
    );

    expect(guard.canActivate(makeHttpContext({ user: { sub: 'a-1', role: 'admin' } }))).toBe(true);
  });

  it('rejects unauthenticated requests on permission-protected routes', () => {
    const guard = new PermissionsGuard(
      makeReflector({ permissions: [Permission.QUIZ_CREATE] }),
      logger,
    );

    expect(() => guard.canActivate(makeHttpContext({}))).toThrow(UnauthorizedException);
  });
});
