import { UseFilters, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsException,
} from '@nestjs/websockets';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { Server, Socket } from 'socket.io';

import { WsCurrentUser } from '@/common/decorators/ws-current-user.decorator';
import { WsThrottle } from '@/common/decorators/ws-throttle.decorator';
import { WsExceptionFilter } from '@/common/filters/ws-exception.filter';
import { WsJwtGuard, type AuthenticatedSocket } from '@/common/guards/ws-jwt.guard';
import { WsThrottlerGuard } from '@/common/guards/ws-throttler.guard';
import { resolveWsCorsOrigins } from '@/common/utils/ws-cors.util';

import { InstanceApplicationService } from '../../application/instance.application.service';
import { PlayerAlreadyJoinedError } from '../../domain/errors';
import {
  AnswerSubmittedWsDto,
  InstanceIdWsDto,
  PlayerFinishedWsDto,
  QuestionRevealedWsDto,
} from '../../dto/request';

import { INSTANCE_WS_RATE_LIMITS as WS_RATE_LIMITS } from './instance-ws-rate-limits';

import type { JwtPayload } from '@/common/guards/jwt.guard';

const ERR_NOT_HOST = {
  code: 'INSTANCE_NOT_HOST',
  message: 'Only the host can perform this action',
};
const ERR_FORBIDDEN = { code: 'FORBIDDEN', message: 'You do not have permission for this action' };

@WebSocketGateway({
  namespace: '/instances',
  cors: {
    origin: resolveWsCorsOrigins(),
    credentials: true,
  },
})
@UseFilters(WsExceptionFilter)
@UseGuards(WsJwtGuard, WsThrottlerGuard)
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: (errors) =>
      new WsException({
        code: 'MALFORMED_EVENT',
        message:
          errors
            .map((e) => Object.values(e.constraints ?? {}).join(', '))
            .filter(Boolean)
            .join('; ') || 'Invalid WebSocket payload',
      }),
  }),
)
export class InstanceGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly instanceAppService: InstanceApplicationService,
    private readonly wsJwtGuard: WsJwtGuard,
    @InjectPinoLogger(InstanceGateway.name)
    private readonly logger: PinoLogger,
  ) {}

  afterInit(): void {
    this.instanceAppService.setServer(this.server);
    this.wsJwtGuard.attachAuthMiddleware(this.server);
  }

  private async isHostCached(
    client: Socket,
    instanceId: string,
    user: JwtPayload,
  ): Promise<boolean> {
    const cached = (client.data.hostInstances ?? {})[instanceId];
    if (typeof cached === 'boolean') return cached;
    const fresh = await this.instanceAppService.handleStartGameSocket(instanceId, user);
    client.data.hostInstances = {
      ...(client.data.hostInstances ?? {}),
      [instanceId]: fresh,
    };
    return fresh;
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

    this.logger.info({ event: 'client_connected', socketId: client.id, userId: user.sub });
  }

  handleDisconnect(client: Socket): void {
    this.logger.info({ event: 'client_disconnected', socketId: client.id });

    const authClient = client as AuthenticatedSocket;
    const trackedIds =
      client.data.instanceIds instanceof Set
        ? Array.from(client.data.instanceIds as Set<string>)
        : [];
    const activeRooms = Array.from(client.rooms).filter((r) => r !== client.id);
    const allRooms = Array.from(
      new Set([
        ...trackedIds,
        ...activeRooms,
        ...(client.data.instanceId ? [String(client.data.instanceId)] : []),
      ]),
    );
    const primaryInstanceId = allRooms[0] ?? '';
    const userId = authClient.user?.sub;

    void Promise.allSettled([
      ...activeRooms.map((roomId) => client.leave(roomId)),
      this.instanceAppService.handlePlayerLeftSocket({
        socketId: client.id,
        instanceId: primaryInstanceId,
        userId,
        isExplicitLeave: false,
      }),
    ]).then((settled) => {
      const rejected = settled.flatMap((entry) =>
        entry.status === 'rejected' ? [entry.reason] : [],
      );
      if (rejected.length > 0) {
        this.logger.warn({
          event: 'instance_disconnect_cleanup_partial_failure',
          socketId: client.id,
          failed: rejected.length,
          error: rejected.map((r) => (r instanceof Error ? r.message : String(r))).join('; '),
        });
      }
    });
  }

  @WsThrottle(WS_RATE_LIMITS.instanceJoin)
  @SubscribeMessage('join_instance')
  async handleJoinInstance(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const { instanceId } = data;

    // Validate membership/join BEFORE joining the Socket.IO room so rejected
    // or unauthorized clients never receive room broadcasts.
    try {
      await this.instanceAppService.joinInstance(instanceId, user);
    } catch (err) {
      if (!(err instanceof PlayerAlreadyJoinedError)) {
        // Allow already-registered players to reconnect to an in-progress/countdown instance.
        const isExistingMember = await this.instanceAppService.isExistingInstanceMember(
          instanceId,
          user.sub,
        );
        if (!isExistingMember) {
          this.logger.warn({
            event: 'ws_join_instance_rejected',
            instanceId,
            userId: user.sub,
            error: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      }
    }

    const result = await this.instanceAppService.handleJoinInstanceSocket(instanceId, user);
    if (result.status === 'running') {
      await this.instanceAppService.restorePlayerOnReconnect(instanceId, user.sub);
    }
    const isHost = await this.instanceAppService.handleStartGameSocket(instanceId, user);
    client.data.hostInstances = {
      ...(client.data.hostInstances ?? {}),
      [instanceId]: isHost,
    };

    await client.join(instanceId);
    client.data.instanceId = instanceId;
    if (!(client.data.instanceIds instanceof Set)) {
      client.data.instanceIds = new Set<string>();
    }
    (client.data.instanceIds as Set<string>).add(instanceId);

    this.instanceAppService.handlePlayerJoinedSocket({
      socketId: client.id,
      instanceId,
      user,
      isHost,
    });

    this.logger.info({
      event: 'ws_player_joined',
      instanceId,
      userId: user.sub,
      socketId: client.id,
    });

    return {
      event: 'joined',
      data: {
        instanceId,
        status: result.status,
        quizTitle: result.quizTitle,
      },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceJoin)
  @SubscribeMessage('leave_instance')
  async handleLeaveInstance(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const { instanceId } = data;

    await client.leave(instanceId);
    if (client.data.instanceId === instanceId) {
      delete client.data.instanceId;
    }
    if (client.data.instanceIds instanceof Set) {
      (client.data.instanceIds as Set<string>).delete(instanceId);
    }
    await this.instanceAppService.handlePlayerLeftSocket({
      socketId: client.id,
      instanceId,
      userId: user.sub,
      isExplicitLeave: true,
    });

    this.logger.info({
      event: 'ws_player_left',
      instanceId,
      userId: user.sub,
      socketId: client.id,
    });

    return {
      event: 'left',
      data: { instanceId },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceStartGame)
  @SubscribeMessage('start_game')
  async handleStartGame(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const { instanceId } = data;

    const isHost = await this.isHostCached(client, instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_FORBIDDEN };
    }

    const result = await this.instanceAppService.startInstance(instanceId, user);

    this.logger.info({
      event: 'ws_game_started',
      instanceId,
      userId: user.sub,
    });

    return { event: 'ack', data: result };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceStartCountdown)
  @SubscribeMessage('start_countdown')
  async handleStartCountdown(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const { instanceId } = data;

    const isHost = await this.isHostCached(client, instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_FORBIDDEN };
    }

    const result = await this.instanceAppService.startCountdownForController(instanceId, user);

    this.logger.info({
      event: 'ws_countdown_started',
      instanceId,
      userId: user.sub,
    });

    return {
      event: 'ack',
      data: { ...result, instanceId },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceCancelCountdown)
  @SubscribeMessage('cancel_countdown')
  async handleCancelCountdown(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const { instanceId } = data;

    const isHost = await this.isHostCached(client, instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_FORBIDDEN };
    }

    const result = await this.instanceAppService.cancelCountdownForController(instanceId, user);

    this.logger.info({
      event: 'ws_countdown_cancelled',
      instanceId,
      userId: user.sub,
    });

    return {
      event: 'ack',
      data: { ...result, instanceId },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceAnswerSubmitted)
  @SubscribeMessage('answer_submitted')
  async handleAnswerSubmitted(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: AnswerSubmittedWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const result = await this.instanceAppService.handleAnswerSubmittedSocket(data, user);

    if (!result.accepted) {
      this.logger.warn({
        event: 'ws_answer_rejected',
        instanceId: data.instanceId,
        userId: user.sub,
        reason: result.reason,
        questionId: data.questionId,
      });
      return {
        event: 'error',
        data: { code: result.reason ?? 'REJECTED', message: 'Answer not accepted' },
      };
    }

    this.logger.info({
      event: 'ws_answer_submitted',
      instanceId: data.instanceId,
      userId: user.sub,
      attemptId: result.attemptId,
      questionId: data.questionId,
    });

    return {
      event: 'ack',
      data: {
        questionId: data.questionId,
        attemptId: result.attemptId,
        received: true,
      },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceQuestionRevealed)
  @SubscribeMessage('question_revealed')
  async handleQuestionRevealed(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: QuestionRevealedWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const isHost = await this.isHostCached(client, data.instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_NOT_HOST };
    }

    this.server.to(data.instanceId).emit('question_revealed', {
      questionNumber: data.questionNumber,
      totalQuestions: data.totalQuestions,
      timestamp: new Date().toISOString(),
    });

    return { event: 'ack', data: { received: true } };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceUpdateLeaderboard)
  @SubscribeMessage('update_leaderboard')
  async handleUpdateLeaderboard(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const isHost = await this.isHostCached(client, data.instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_NOT_HOST };
    }

    return { event: 'ack', data: { received: true } };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceAnswerSubmitted)
  @SubscribeMessage('player_finished')
  async handlePlayerFinished(
    @ConnectedSocket() _client: Socket,
    @MessageBody() data: PlayerFinishedWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const result = await this.instanceAppService.handlePlayerFinishedSocket(
      data.instanceId,
      user,
      data.attemptId ?? null,
    );

    this.logger.info({
      event: 'ws_player_finished',
      instanceId: data.instanceId,
      userId: user.sub,
      marked: result.marked,
      allFinished: result.allFinished,
    });

    return {
      event: 'ack',
      data: {
        received: true,
        marked: result.marked,
        allFinished: result.allFinished,
      },
    };
  }

  @WsThrottle(WS_RATE_LIMITS.instanceEndGame)
  @SubscribeMessage('end_game')
  async handleEndGame(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: InstanceIdWsDto,
    @WsCurrentUser() user: JwtPayload,
  ): Promise<{ event: string; data: Record<string, unknown> }> {
    const isHost = await this.isHostCached(client, data.instanceId, user);
    if (!isHost) {
      return { event: 'error', data: ERR_NOT_HOST };
    }

    await this.instanceAppService.handleEndGameSocket(data.instanceId, user);

    return { event: 'ack', data: { received: true, finished: true } };
  }
}
