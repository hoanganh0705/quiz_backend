import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { WsException } from '@nestjs/websockets';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';

/**
 * Extracts the authenticated user from a WebSocket client.
 * Throws `WsException` if the socket is not authenticated.
 */
export const WsCurrentUser = createParamDecorator(
  (data: keyof JwtPayload | undefined, ctx: ExecutionContext) => {
    const client: AuthenticatedSocket = ctx.switchToWs().getClient();
    const user = client.user;

    if (!user) {
      throw new WsException('User is not authenticated');
    }

    if (!data) {
      return user;
    }

    return user[data];
  },
);

/**
 * Extracts the authenticated user from a WebSocket client, or returns
 * `undefined` if unauthenticated.
 */
export const OptionalWsCurrentUser = createParamDecorator(
  (data: keyof JwtPayload | undefined, ctx: ExecutionContext) => {
    const client: AuthenticatedSocket = ctx.switchToWs().getClient();
    const user = client.user;

    if (!user) {
      return undefined;
    }

    if (!data) {
      return user;
    }

    return user[data];
  },
);
