/**
 * Comment Gateway
 *
 * Real-time WebSocket gateway for delivering comment lifecycle events
 * (created, edited, deleted, voted) to connected clients.
 *
 * Clients connect with a JWT token via handshake auth.
 * On connect, the client joins a user-scoped room `user:{userId}` for personal events.
 * Clients also join quiz-scoped rooms `quiz:{quizId}` to receive comment events
 * for quizzes they are viewing.
 *
 * When comment events are published via CommentDomainEventBus, this gateway
 * broadcasts them to all connected sockets subscribed to the relevant quiz room.
 */

import { UseFilters, UseGuards } from '@nestjs/common';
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
import { WsThrottle } from '@/common/decorators/ws-throttle.decorator';
import { WsExceptionFilter } from '@/common/filters/ws-exception.filter';
import { WsJwtGuard, type AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';
import { WsThrottlerGuard } from '@/common/guards/ws-throttler.guard';
import { isUuid } from '@/common/utils/cursor.util';
import { resolveWsCorsOrigins } from '@/common/utils/ws-cors.util';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { CommentDomainEvent } from '@/modules/comment/domain/events';

const NAMESPACE = '/comments';
const USER_ROOM_PREFIX = 'user:';
const QUIZ_ROOM_PREFIX = 'quiz:';
const MAX_QUIZ_ROOMS_PER_SOCKET = 20;

@WebSocketGateway({
  namespace: NAMESPACE,
  cors: {
    origin: resolveWsCorsOrigins(),
    credentials: true,
  },
})
@UseFilters(WsExceptionFilter)
@UseGuards(WsJwtGuard, WsThrottlerGuard)
export class CommentGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly userSockets = new Map<string, Set<string>>();

  constructor(
    private readonly wsJwtGuard: WsJwtGuard,
    @InjectPinoLogger(CommentGateway.name)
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
      event: 'comment_gateway_client_connected',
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
      event: 'comment_gateway_client_disconnected',
      socketId: client.id,
      userId,
    });
  }

  /**
   * Subscribe to a quiz's comment stream.
   * The client joins the quiz-scoped room to receive all comment events
   * for that quiz.
   */
  @WsThrottle({ default: { limit: 30, ttl: 60_000 } })
  @SubscribeMessage('subscribe_quiz')
  handleSubscribeQuiz(
    @ConnectedSocket() client: Socket,
    @WsCurrentUser() _user: JwtPayload,
    @MessageBody() data: { quizId: string },
  ): { event: 'subscribed'; type: 'quiz'; quizId: string } | { event: 'error'; message: string } {
    const quizId = data?.quizId;
    if (!isUuid(quizId)) {
      this.logger.warn({
        event: 'comment_gateway_invalid_subscribe',
        socketId: client.id,
        reason: 'invalid_quiz_id',
      });
      return { event: 'error', message: 'Invalid quizId' };
    }

    const targetRoom = `${QUIZ_ROOM_PREFIX}${quizId}`;
    const existingQuizRooms = Array.from(client.rooms ?? []).filter((room) =>
      room.startsWith(QUIZ_ROOM_PREFIX),
    );
    if (
      !existingQuizRooms.includes(targetRoom) &&
      existingQuizRooms.length >= MAX_QUIZ_ROOMS_PER_SOCKET
    ) {
      this.logger.warn({
        event: 'comment_gateway_room_limit_exceeded',
        socketId: client.id,
        quizId,
      });
      return { event: 'error', message: 'Maximum quiz room subscriptions reached' };
    }

    void client.join(targetRoom);

    this.logger.debug({
      event: 'comment_gateway_client_subscribed_quiz',
      socketId: client.id,
      quizId,
    });

    return { event: 'subscribed', type: 'quiz', quizId };
  }

  /**
   * Unsubscribe from a quiz's comment stream.
   */
  @WsThrottle({ default: { limit: 30, ttl: 60_000 } })
  @SubscribeMessage('unsubscribe_quiz')
  handleUnsubscribeQuiz(
    @ConnectedSocket() client: Socket,
    @WsCurrentUser() _user: JwtPayload,
    @MessageBody() data: { quizId: string },
  ): { event: 'unsubscribed'; type: 'quiz'; quizId: string } {
    const quizId = data?.quizId;
    if (!isUuid(quizId)) {
      return { event: 'unsubscribed', type: 'quiz', quizId: '' };
    }

    void client.leave(`${QUIZ_ROOM_PREFIX}${quizId}`);

    this.logger.debug({
      event: 'comment_gateway_client_unsubscribed_quiz',
      socketId: client.id,
      quizId,
    });

    return { event: 'unsubscribed', type: 'quiz', quizId };
  }

  /**
   * Ping handler — returns connection status for the authenticated user.
   */
  @WsThrottle({ default: { limit: 60, ttl: 60_000 } })
  @SubscribeMessage('ping')
  handlePing(@WsCurrentUser() user: JwtPayload): Promise<{
    ok: boolean;
    connectedCount: number;
    localCount: number;
  }> {
    const localCount = this.userSockets.get(user.sub)?.size ?? 0;
    return Promise.resolve({ ok: true, connectedCount: localCount, localCount });
  }

  /**
   * Broadcast a comment event to all clients subscribed to the quiz room.
   * Called by CommentWebSocketListener after subscribing to CommentDomainEventBus.
   * Only events with a quizId are broadcast to quiz rooms.
   */
  pushToQuiz(event: CommentDomainEvent): void {
    // Only events with quizId can be broadcast to quiz rooms
    if (!('quizId' in event) || !event.quizId) {
      return;
    }

    const quizRoom = `${QUIZ_ROOM_PREFIX}${event.quizId}`;
    const payload = this.serializeEvent(event);

    this.server.to(quizRoom).emit('comment', payload);

    this.logger.debug({
      event: 'comment_pushed_to_quiz',
      eventType: event.eventType,
      quizId: event.quizId,
      room: quizRoom,
    });
  }

  /**
   * Push a personal notification to a specific user (e.g., when they are
   * mentioned in a comment or when someone replies to their comment).
   */
  pushToUser(userId: string, event: CommentDomainEvent): void {
    const userRoom = `${USER_ROOM_PREFIX}${userId}`;
    const payload = this.serializeEvent(event);

    this.server.to(userRoom).emit('comment', payload);

    this.logger.debug({
      event: 'comment_pushed_to_user',
      eventType: event.eventType,
      userId,
      room: userRoom,
    });
  }

  private serializeEvent(event: CommentDomainEvent): Record<string, unknown> {
    const base = {
      eventType: event.eventType,
      timestamp: event.timestamp instanceof Date ? event.timestamp.toISOString() : event.timestamp,
    };

    switch (event.eventType) {
      case 'comment_created':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          parentCommentId: event.parentCommentId,
          authorId: event.authorId,
          authorUsername: event.authorUsername,
          isReply: event.isReply,
          snapshot: event.snapshot,
        };

      case 'comment_edited':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          authorId: event.authorId,
          snapshot: event.snapshot,
        };

      case 'comment_deleted':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          authorId: event.authorId,
          parentCommentId: event.parentCommentId,
        };

      case 'comment_hidden':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          snapshot: {
            ...event.snapshot,
            body: '',
            isHidden: true,
          },
        };

      case 'comment_restored':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          snapshot: event.snapshot,
        };

      case 'comment_mentioned':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          mentionedUserId: event.mentionedUserId,
          mentionedUsername: event.mentionedUsername,
          authorId: event.authorId,
          authorUsername: event.authorUsername,
        };

      case 'vote_cast':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          voterId: event.voterId,
          value: event.value,
          votesCount: event.votesCount,
          upvotesCount: event.upvotesCount,
          downvotesCount: event.downvotesCount,
        };

      case 'vote_removed':
        return {
          ...base,
          commentId: event.commentId,
          quizId: event.quizId,
          voterId: event.voterId,
          votesCount: event.votesCount,
          upvotesCount: event.upvotesCount,
          downvotesCount: event.downvotesCount,
        };

      case 'comment_reported':
        return {
          ...base,
          reportId: event.reportId,
          commentId: event.commentId,
          quizId: event.quizId,
          commentExcerpt: event.commentExcerpt,
          reason: event.reason,
        };

      case 'report_reviewed':
        return {
          ...base,
          reportId: event.reportId,
          reviewerId: event.reviewerId,
          status: event.status,
          actionTaken: event.actionTaken,
        };

      default:
        return base;
    }
  }
}
