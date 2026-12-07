import { UseFilters, UseGuards } from '@nestjs/common';
import {
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Server, Socket } from 'socket.io';

import { WsCurrentUser } from '@/common/decorators/ws-current-user.decorator';
import { WsThrottlePublic } from '@/common/decorators/ws-throttle.decorator';
import { WsExceptionFilter } from '@/common/filters/ws-exception.filter';
import { WsJwtGuard } from '@/common/guards/ws-jwt.guard';
import { WsThrottlerGuard } from '@/common/guards/ws-throttler.guard';
import { resolveWsCorsOrigins } from '@/common/utils/ws-cors.util';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';
import type { CoinDomainEvent } from '../../domain/events/coin-domain.events';

const NAMESPACE = '/coins';
const USER_ROOM_PREFIX = 'user:';

const WIRE_EVENT_BALANCE_CHANGED = 'coin:balance_changed' as const;
const WIRE_EVENT_TRANSACTION_RECORDED = 'coin:transaction_recorded' as const;
const WIRE_EVENT_PAYMENT_ORDER_UPDATED = 'payment:order_updated' as const;

@WebSocketGateway({
  namespace: NAMESPACE,
  cors: {
    origin: resolveWsCorsOrigins(),
    credentials: true,
  },
})
@UseFilters(WsExceptionFilter)
@UseGuards(WsJwtGuard, WsThrottlerGuard)
export class CoinGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly userSockets = new Map<string, Set<string>>();

  constructor(
    private readonly wsJwtGuard: WsJwtGuard,
    @InjectPinoLogger(CoinGateway.name)
    private readonly logger: PinoLogger,
  ) {}

  afterInit(): void {
    this.wsJwtGuard.attachAuthMiddleware(this.server);
  }

  async handleConnection(client: Socket): Promise<void> {
    const user = await this.wsJwtGuard.resolveConnectionUser(client);
    if (!user?.sub) {
      this.logger.info({
        event: 'ws_unauth_disconnect',
        socketId: client.id,
      });
      client.disconnect(true);
      return;
    }

    const userId = user.sub;
    void client.join(`${USER_ROOM_PREFIX}${userId}`);

    if (!this.userSockets.has(userId)) {
      this.userSockets.set(userId, new Set());
    }
    this.userSockets.get(userId)!.add(client.id);

    this.logger.info({
      event: 'coin_gateway_client_connected',
      socketId: client.id,
      userId,
    });
  }

  handleDisconnect(client: Socket): void {
    const authClient = client as AuthenticatedSocket;
    const user = authClient.user;
    if (!user?.sub) return;

    const userId = user.sub;
    void client.leave(`${USER_ROOM_PREFIX}${userId}`);

    const sockets = this.userSockets.get(userId);
    if (sockets) {
      sockets.delete(client.id);
      if (sockets.size === 0) {
        this.userSockets.delete(userId);
      }
    }

    this.logger.info({
      event: 'coin_gateway_client_disconnected',
      socketId: client.id,
      userId,
    });
  }

  @WsThrottlePublic()
  @SubscribeMessage('ping')
  handlePing(@WsCurrentUser() user: JwtPayload): Promise<{
    ok: boolean;
    connectedCount: number;
    localCount: number;
  }> {
    const localCount = this.userSockets.get(user.sub)?.size ?? 0;
    return Promise.resolve({ ok: true, connectedCount: localCount, localCount });
  }

  @WsThrottlePublic()
  @SubscribeMessage('subscribe')
  handleSubscribe(
    @ConnectedSocket() client: Socket,
    @WsCurrentUser() user: JwtPayload,
  ): { event: 'subscribed'; userId: string } {
    this.logger.debug({
      event: 'coin_client_subscribed',
      socketId: client.id,
      userId: user.sub,
    });

    return { event: 'subscribed', userId: user.sub };
  }

  pushToUser(event: CoinDomainEvent): void {
    const room = `${USER_ROOM_PREFIX}${event.userId}`;
    const payload = this.serializeEvent(event);
    const eventName = this.eventToWireName(event.eventType);

    this.server.to(room).emit(eventName, payload);

    this.logger.debug({
      event: 'coin_pushed_to_user',
      eventType: event.eventType,
      userId: event.userId,
      room,
      wireEventName: eventName,
    });
  }

  pushPaymentOrderUpdated(payload: {
    userId: string;
    orderId: string;
    status: string;
    amountMinor: number;
    currency: string;
    coinsCredited?: number;
    newBalance?: number;
    timestamp: string;
  }): void {
    const room = `${USER_ROOM_PREFIX}${payload.userId}`;
    this.server.to(room).emit(WIRE_EVENT_PAYMENT_ORDER_UPDATED, payload);

    this.logger.debug({
      event: 'payment_order_updated_pushed_to_user',
      orderId: payload.orderId,
      status: payload.status,
      userId: payload.userId,
      room,
      wireEventName: WIRE_EVENT_PAYMENT_ORDER_UPDATED,
    });
  }

  private eventToWireName(eventType: CoinDomainEvent['eventType']): string {
    switch (eventType) {
      case 'coin.balance_changed':
        return WIRE_EVENT_BALANCE_CHANGED;
      case 'coin.transaction_recorded':
        return WIRE_EVENT_TRANSACTION_RECORDED;
    }
  }

  private serializeEvent(event: CoinDomainEvent): Record<string, unknown> {
    if (event.eventType === 'coin.balance_changed') {
      const iso = this.toIso(event.timestamp);
      return {
        eventType: event.eventType,
        userId: event.userId,
        delta: event.delta,
        newBalance: event.newBalance,
        reason: event.reason,
        referenceType: event.referenceType,
        referenceId: event.referenceId,
        timestamp: iso,
      };
    }

    const iso = this.toIso(event.timestamp);
    return {
      eventType: event.eventType,
      transactionId: event.transactionId,
      userId: event.userId,
      reason: event.reason,
      amount: event.amount,
      balanceAfter: event.balanceAfter,
      referenceType: event.referenceType,
      referenceId: event.referenceId,
      createdAt: iso,
      timestamp: iso,
    };
  }

  private toIso(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value;
  }
}
