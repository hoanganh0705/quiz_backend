import { Inject, Optional, UseFilters, UseGuards, ValidationPipe } from '@nestjs/common';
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

import { IsBoolean, IsUUID } from 'class-validator';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Server, Socket } from 'socket.io';

import { CHAT_THROTTLE_VALUES } from '@/core/config';

import { WsCurrentUser } from '@/common/decorators/ws-current-user.decorator';
import { WsThrottle, WsThrottlePublic } from '@/common/decorators/ws-throttle.decorator';
import { WsExceptionFilter } from '@/common/filters/ws-exception.filter';
import { WsJwtGuard } from '@/common/guards/ws-jwt.guard';
import { WsThrottlerGuard } from '@/common/guards/ws-throttler.guard';
import { resolveWsCorsOrigins } from '@/common/utils/ws-cors.util';

import { BLOCK_REPOSITORY_PORT, FRIENDSHIP_REPOSITORY_PORT } from '@/modules/social/domain/ports';

import { CHAT_REPOSITORY_PORT } from '../../domain/ports';
import { CHAT_WS_EVENTS, CHAT_WS_NAMESPACE } from '../../domain/types';
import { ChatPresenceService } from '../../infrastructure/presence/chat-presence.service';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';
import type { BlockRepositoryPort, FriendshipRepositoryPort } from '@/modules/social/domain/ports';
import type { ChatRealtimePort, ChatRepositoryPort } from '../../domain/ports';
import type {
  ChatMessageDeletedEventPayload,
  ChatMessageEventPayload,
  ChatMessageReactionEventPayload,
  ChatPresenceEventPayload,
  ChatReadEventPayload,
  ChatTypingEventPayload,
} from '../../domain/types';

const USER_ROOM_PREFIX = 'user:';
const PRESENCE_FANOUT_LIMIT = 200;

export class TypingClientDto {
  @IsUUID()
  readonly conversationId!: string;

  @IsBoolean()
  readonly isTyping!: boolean;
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

  private readonly presenceService: ChatPresenceService;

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
    @Optional()
    presence?: ChatPresenceService,
  ) {
    this.presenceService = presence ?? new ChatPresenceService();
  }

  afterInit(): void {
    this.wsJwtGuard.attachAuthMiddleware(this.server);
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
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
      await client.join(`${USER_ROOM_PREFIX}${userId}`);

      const { wasOffline, activeSockets } = await this.presenceService.registerSocket(
        userId,
        client.id,
      );

      this.logger.info({
        event: 'chat_gateway_client_connected',
        socketId: client.id,
        userId,
        activeSockets,
      });

      if (wasOffline) {
        await this.broadcastPresenceToOnlineFriends(userId, true);
      }
    } catch (error) {
      this.logger.warn({
        event: 'chat_gateway_connection_error',
        socketId: client.id,
        error: error instanceof Error ? error.message : String(error),
      });
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const authClient = client as AuthenticatedSocket;
    const userId = authClient.user?.sub;
    if (!userId) return;

    const { wentOffline } = await this.presenceService.unregisterSocket(userId, client.id);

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
    return this.presenceService.isLocallyOnline(userId);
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

  emitReaction(recipientIds: readonly string[], payload: ChatMessageReactionEventPayload): void {
    this.emitToUsers(recipientIds, CHAT_WS_EVENTS.REACTION, payload);
  }

  @WsThrottlePublic()
  @SubscribeMessage(CHAT_WS_EVENTS.PING)
  async handlePing(
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ ok: boolean; connectedCount: number }> {
    return {
      ok: true,
      connectedCount: await this.presenceService.getActiveSocketCount(user.sub),
    };
  }

  @WsThrottle({ default: CHAT_THROTTLE_VALUES.wsPresenceSync })
  @SubscribeMessage(CHAT_WS_EVENTS.PRESENCE_SYNC)
  async handlePresenceSync(
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ onlineUserIds: string[] }> {
    const friends = await this.friendshipRepository.getFriends(user.sub, PRESENCE_FANOUT_LIMIT);
    const friendIds = friends.map((f) => f.userId);
    const candidates = await this.presenceService.filterOnlineUserIds(friendIds);

    // Reconcile Redis presence against live Socket.IO room membership so stale
    // socket IDs left behind by server restarts never show offline users online.
    if (!this.server || typeof this.server.in !== 'function' || candidates.length === 0) {
      return { onlineUserIds: candidates };
    }

    const verified = await Promise.all(
      candidates.map(async (friendId) => {
        try {
          const room = this.server.in(`${USER_ROOM_PREFIX}${friendId}`);
          if (typeof room?.fetchSockets !== 'function') {
            return friendId;
          }
          const sockets = await room.fetchSockets();
          if (sockets.length > 0) {
            return friendId;
          }
          await this.presenceService.clearUserPresence(friendId);
          return null;
        } catch {
          return friendId;
        }
      }),
    );

    return { onlineUserIds: verified.filter((id): id is string => id !== null) };
  }

  @WsThrottle({ default: CHAT_THROTTLE_VALUES.wsTyping })
  @SubscribeMessage(CHAT_WS_EVENTS.TYPING)
  async handleTyping(
    @ConnectedSocket() _client: Socket,
    @WsCurrentUser() user: JwtPayload,
    @MessageBody(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    )
    body: TypingClientDto,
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

    const [aBlockedB, bBlockedA, friendship] = await Promise.all([
      this.blockRepository.isBlocked(user.sub, peerId),
      this.blockRepository.isBlocked(peerId, user.sub),
      this.friendshipRepository.findAcceptedFriendship(user.sub, peerId),
    ]);
    if (aBlockedB || bBlockedA || !friendship) {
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
      const friendIds = friends.map((f) => f.userId);
      const targetFriendIds = this.presenceService.hasDistributedBacking
        ? friendIds
        : await this.presenceService.filterOnlineUserIds(friendIds);

      if (targetFriendIds.length === 0) return;

      const payload: ChatPresenceEventPayload = { userId, online };
      this.emitToUsers(targetFriendIds, CHAT_WS_EVENTS.PRESENCE, payload);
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
