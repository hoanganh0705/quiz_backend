import { Inject, UseFilters, UseGuards } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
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
import { WsJwtGuard, type AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';
import { WsThrottlerGuard } from '@/common/guards/ws-throttler.guard';
import { resolveWsCorsOrigins } from '@/common/utils/ws-cors.util';

import { WsExceptionFilter } from '@/modules/instance/transport/filters/ws-exception.filter';
import {
  BLOCK_REPOSITORY_PORT,
  FRIENDSHIP_REPOSITORY_PORT,
} from '@/modules/social/domain/ports';

import { CHAT_REPOSITORY_PORT } from '../../domain/ports';
import { CHAT_WS_EVENTS, CHAT_WS_NAMESPACE } from '../../domain/types';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type {
  BlockRepositoryPort,
  FriendshipRepositoryPort,
} from '@/modules/social/domain/ports';
import type { ChatRealtimePort, ChatRepositoryPort } from '../../domain/ports';
import type {
  ChatMessageDeletedEventPayload,
  ChatMessageEventPayload,
  ChatPresenceEventPayload,
  ChatReadEventPayload,
  ChatTypingEventPayload,
} from '../../domain/types';

const USER_ROOM_PREFIX = 'user:';
const PRESENCE_FANOUT_LIMIT = 200;

interface TypingClientPayload {
  readonly conversationId?: string;
  readonly isTyping?: boolean;
}

@WebSocketGateway({
  namespace: CHAT_WS_NAMESPACE,
  cors: {
    origin: resolveWsCorsOrigins(),
    credentials: true,
  },
})
@UseFilters(WsExceptionFilter)
@UseGuards(WsJwtGuard, WsThrottlerGuard)
export class ChatGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, ChatRealtimePort
{
  @WebSocketServer()
  server!: Server;

  private readonly userSockets = new Map<string, Set<string>>();

  constructor(
    private readonly wsJwtGuard: WsJwtGuard,
    @Inject(CHAT_REPOSITORY_PORT)
    private readonly chatRepository: ChatRepositoryPort,
    @Inject(FRIENDSHIP_REPOSITORY_PORT)
    private readonly friendshipRepository: FriendshipRepositoryPort,
    @Inject(BLOCK_REPOSITORY_PORT)
    private readonly blockRepository: BlockRepositoryPort,
    @InjectPinoLogger(ChatGateway.name)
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
        namespace: CHAT_WS_NAMESPACE,
        socketId: client.id,
      });
      client.disconnect(true);
      return;
    }

    const userId = user.sub;
    void client.join(`${USER_ROOM_PREFIX}${userId}`);

    let sockets = this.userSockets.get(userId);
    const wasOffline = !sockets || sockets.size === 0;
    if (!sockets) {
      sockets = new Set();
      this.userSockets.set(userId, sockets);
    }
    sockets.add(client.id);

    this.logger.info({
      event: 'chat_gateway_client_connected',
      socketId: client.id,
      userId,
      activeSockets: sockets.size,
    });

    if (wasOffline) {
      await this.broadcastPresenceToOnlineFriends(userId, true);
    }
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const authClient = client as AuthenticatedSocket;
    const userId = authClient.user?.sub;
    if (!userId) return;

    void client.leave(`${USER_ROOM_PREFIX}${userId}`);

    const sockets = this.userSockets.get(userId);
    let wentOffline = false;
    if (sockets) {
      sockets.delete(client.id);
      if (sockets.size === 0) {
        this.userSockets.delete(userId);
        wentOffline = true;
      }
    }

    this.logger.info({
      event: 'chat_gateway_client_disconnected',
      socketId: client.id,
      userId,
      wentOffline,
    });

    if (wentOffline) {
      await this.broadcastPresenceToOnlineFriends(userId, false);
    }
  }

  isUserOnline(userId: string): boolean {
    const sockets = this.userSockets.get(userId);
    return Boolean(sockets && sockets.size > 0);
  }

  emitMessage(recipientIds: readonly string[], payload: ChatMessageEventPayload): void {
    this.emitToUsers(recipientIds, CHAT_WS_EVENTS.MESSAGE, payload);
  }

  emitRead(recipientIds: readonly string[], payload: ChatReadEventPayload): void {
    this.emitToUsers(recipientIds, CHAT_WS_EVENTS.READ, payload);
  }

  emitMessageDeleted(
    recipientIds: readonly string[],
    payload: ChatMessageDeletedEventPayload,
  ): void {
    this.emitToUsers(recipientIds, CHAT_WS_EVENTS.MESSAGE_DELETED, payload);
  }

  @WsThrottlePublic()
  @SubscribeMessage('ping')
  handlePing(@WsCurrentUser() user: JwtPayload): { ok: boolean; connectedCount: number } {
    return {
      ok: true,
      connectedCount: this.userSockets.get(user.sub)?.size ?? 0,
    };
  }

  @WsThrottlePublic()
  @SubscribeMessage('chat:presence_sync')
  async handlePresenceSync(
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ onlineUserIds: string[] }> {
    const friends = await this.friendshipRepository.getFriends(user.sub, PRESENCE_FANOUT_LIMIT);
    const onlineUserIds = friends
      .map((f) => f.userId)
      .filter((friendId) => this.isUserOnline(friendId));
    return { onlineUserIds };
  }

  @SubscribeMessage(CHAT_WS_EVENTS.TYPING)
  async handleTyping(
    @ConnectedSocket() _client: Socket,
    @WsCurrentUser() user: JwtPayload,
    @MessageBody() body: TypingClientPayload,
  ): Promise<{ ok: boolean }> {
    if (!body?.conversationId || typeof body.isTyping !== 'boolean') {
      return { ok: false };
    }

    const conversation = await this.chatRepository.findConversationById(body.conversationId);
    if (
      !conversation ||
      (conversation.participantAId !== user.sub && conversation.participantBId !== user.sub)
    ) {
      return { ok: false };
    }

    const peerId =
      conversation.participantAId === user.sub
        ? conversation.participantBId
        : conversation.participantAId;

    const [aBlockedB, bBlockedA] = await Promise.all([
      this.blockRepository.isBlocked(user.sub, peerId),
      this.blockRepository.isBlocked(peerId, user.sub),
    ]);
    if (aBlockedB || bBlockedA) {
      return { ok: false };
    }

    const eventPayload: ChatTypingEventPayload = {
      conversationId: body.conversationId,
      userId: user.sub,
      isTyping: body.isTyping,
    };
    this.emitToUsers([peerId], CHAT_WS_EVENTS.TYPING, eventPayload);
    return { ok: true };
  }

  private emitToUsers(recipientIds: readonly string[], event: string, payload: unknown): void {
    if (!this.server) return;
    const uniqueIds = new Set(recipientIds);
    for (const userId of uniqueIds) {
      this.server.to(`${USER_ROOM_PREFIX}${userId}`).emit(event, payload);
    }
  }

  private async broadcastPresenceToOnlineFriends(userId: string, online: boolean): Promise<void> {
    if (!this.server) return;
    try {
      const friends = await this.friendshipRepository.getFriends(userId, PRESENCE_FANOUT_LIMIT);
      const onlineFriendIds = friends
        .map((f) => f.userId)
        .filter((friendId) => this.isUserOnline(friendId));

      if (onlineFriendIds.length === 0) return;

      const payload: ChatPresenceEventPayload = { userId, online };
      this.emitToUsers(onlineFriendIds, CHAT_WS_EVENTS.PRESENCE, payload);
    } catch (error) {
      this.logger.warn({
        event: 'chat_presence_broadcast_failed',
        userId,
        online,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    }
  }
}
