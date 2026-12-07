import {
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';

import { jwtConfig } from '@/core/config';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { isUserRole } from '../types/user-role.type';
import { SessionRevocationRegistry } from './session-revocation.registry';

import type { Request } from 'express';
import type { JwtConfig } from '@/core/config';
import type { JwtPayload } from '../types/jwt-payload.type';

export type { JwtPayload };

type AuthenticatedRequest = Request & {
  user?: JwtPayload;
};

@Injectable()
export class JwtGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(jwtConfig.KEY)
    private readonly jwt: JwtConfig,
    private readonly reflector: Reflector,
    @Optional()
    private readonly sessionRevocationRegistry?: SessionRevocationRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = request?.headers?.authorization;

    if (isPublic) {
      if (authHeader) {
        try {
          const payload = await this.verifyBearerHeader(authHeader);
          if (payload) {
            request.user = payload;
          }
        } catch {
          // Public endpoint: proceed without authenticated user on token error
        }
      }
      return true;
    }

    if (!authHeader) {
      throw new UnauthorizedException('Authorization header is missing');
    }

    request.user = await this.verifyBearerHeader(authHeader);
    return true;
  }

  private async verifyBearerHeader(authHeader: string): Promise<JwtPayload> {
    const [scheme, token] = authHeader.trim().split(/\s+/);
    if (scheme !== 'Bearer' || !token) {
      throw new UnauthorizedException('Invalid authorization header format');
    }

    let payload: JwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.jwt.accessSecret,
        issuer: this.jwt.issuer,
        audience: this.jwt.audience,
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    if (!payload?.sub || !isUserRole(payload.role)) {
      throw new UnauthorizedException('Invalid access token payload');
    }

    if (
      this.sessionRevocationRegistry?.isSessionRevoked(
        payload.sessionId ?? '',
        payload.sub,
        payload.iat,
      )
    ) {
      throw new UnauthorizedException('Session has been revoked');
    }

    return payload;
  }
}
