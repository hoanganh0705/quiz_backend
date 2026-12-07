import { CanActivate, ExecutionContext, Inject, Injectable, Optional } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { WsException } from '@nestjs/websockets';

import { jwtConfig } from '@/core/config';

import { isUserRole } from '@/common/types/user-role.type';

import { SessionRevocationRegistry } from './session-revocation.registry';

import type { Server, Socket } from 'socket.io';
import type { JwtConfig } from '@/core/config';
import type { JwtPayload } from '@/common/guards/jwt.guard';

export type AuthenticatedSocket = Socket & { user?: JwtPayload };

/**
 * Name of the frontend access-token cookie sent on WebSocket handshakes
 * (`quiz_frontend/src/lib/auth/auth-cookies.ts`). Distinct from the backend's
 * HttpOnly `refreshToken` cookie.
 */
export const WS_AUTH_COOKIE_NAME = 'auth_token';

@Injectable()
export class WsJwtGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(jwtConfig.KEY)
    private readonly jwt: JwtConfig,
    @Optional()
    private readonly sessionRevocationRegistry?: SessionRevocationRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const client: AuthenticatedSocket = context.switchToWs().getClient();
    if (client.user?.sub && isUserRole(client.user.role)) {
      if (this.isTokenExpired(client.user)) {
        client.user = undefined;
        client.disconnect(true);
        throw new WsException('WebSocket authentication token has expired');
      }
      if (this.isSessionRevoked(client.user)) {
        client.user = undefined;
        client.disconnect(true);
        throw new WsException('Session has been revoked');
      }
      return true;
    }

    const payload = await this.authenticate(client);
    if (!payload) {
      throw new WsException('WebSocket authentication token is missing or invalid');
    }

    client.user = payload;
    return true;
  }

  /** Registers Socket.IO handshake middleware to populate `socket.user` before connect. */
  attachAuthMiddleware(server: Server): void {
    server.use((socket, next) => {
      void this.authenticate(socket)
        .then((user) => {
          if (user?.sub) {
            (socket as AuthenticatedSocket).user = user;
            next();
          } else {
            next(new Error('Unauthorized'));
          }
        })
        .catch((err: unknown) => {
          next(err instanceof Error ? err : new Error('Unauthorized'));
        });
    });
  }

  /** Returns the authenticated user on a connecting socket, running JWT verification if needed. */
  async resolveConnectionUser(client: Socket): Promise<JwtPayload | null> {
    const authClient = client as AuthenticatedSocket;
    if (authClient.user?.sub) {
      if (this.isTokenExpired(authClient.user) || this.isSessionRevoked(authClient.user)) {
        authClient.user = undefined;
        return null;
      }
      return authClient.user;
    }

    const authenticatedUser = await this.authenticate(client);
    if (authenticatedUser?.sub) {
      authClient.user = authenticatedUser;
      return authenticatedUser;
    }

    return null;
  }

  async authenticate(client: Socket): Promise<JwtPayload | null> {
    const token = this.extractToken(client);
    if (!token) return null;

    try {
      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.jwt.accessSecret,
        issuer: this.jwt.issuer,
        audience: this.jwt.audience,
      });

      if (!payload?.sub || !isUserRole(payload.role)) {
        return null;
      }

      if (this.isSessionRevoked(payload)) {
        return null;
      }

      return payload;
    } catch {
      return null;
    }
  }

  private isTokenExpired(payload: JwtPayload): boolean {
    return typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now();
  }

  private isSessionRevoked(payload: JwtPayload): boolean {
    return Boolean(
      this.sessionRevocationRegistry?.isSessionRevoked(
        payload.sessionId ?? '',
        payload.sub,
        payload.iat,
      ),
    );
  }

  private extractToken(client: Socket): string | null {
    const auth = client.handshake.auth as { token?: string } | undefined;
    if (auth?.token) return auth.token;

    const authHeader = client.handshake.headers.authorization;
    if (authHeader) {
      const [scheme, token] = authHeader.trim().split(/\s+/);
      if (scheme === 'Bearer' && token) return token;
    }

    const cookieHeader = client.handshake.headers.cookie;
    if (cookieHeader) {
      const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${WS_AUTH_COOKIE_NAME}=([^;]*)`));
      if (match) {
        try {
          return decodeURIComponent(match[1]);
        } catch {
          return null;
        }
      }
    }

    return null;
  }
}
