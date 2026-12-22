import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { encodeBase64JsonCursor } from '@/common/utils/cursor.util';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { InstanceService } from '../domain/instance.service';
import { INSTANCE_DOMAIN_EVENT_BUS } from '../domain/events';
import type { InstanceDomainEventBusPort } from '../domain/events';
import { SOCKET_CONNECTION_REGISTRY_PORT } from '../domain/ports';
import type { SocketConnectionRegistryPort } from '../domain/ports';
import {
  InstanceCreatedEvent,
  PlayerJoinedEvent,
  PlayerAttemptStartedEvent,
  PlayerXpEarnedEvent,
  PlayerFinishedEvent,
  PlayerDisconnectedEvent,
  PlayerAnsweredEvent,
  InstanceStartedEvent,
  InstanceClosedEvent,
  InstanceFinishedEvent,
  CountdownStartedEvent,
  CountdownCancelledEvent,
  CountdownCompletedEvent,
} from '../domain/events';
import {
  InstanceCountdownAlreadyStartedError,
  InstanceAlreadyStartedError,
} from '../domain/errors';
import type { Server } from 'socket.io';
import { INSTANCE_WS_EVENTS } from '../transport/gateway/instance-ws.events';
import { InstanceResponseMapper } from '../mappers/instance-response.mapper';
import type { LeaderboardCursorPayload } from '../domain/ports';
import { AttemptApplicationService } from '@/modules/attempt/application/attempt.application.service';
import { EntitlementService } from '@/modules/vip/application/entitlement.service';
import { VipRequiredLargeRoomError } from '@/modules/vip/domain/errors/vip-domain.errors';
import {
  CloseInstanceResponseDto,
  CreateInstanceResponseDto,
  InstanceDetailResponseDto,
  InstanceLeaderboardResponseDto,
  InstanceListResponseDto,
  InstancePlayersResponseDto,
  JoinInstanceResponseDto,
  StartCountdownResponseDto,
  StartInstanceResponseDto,
} from '../dto/response';

export const HOST_DISCONNECT_GRACE_PERIOD_MS = 20_000;
export const PLAYER_RECONNECT_GRACE_PERIOD_MS = 60_000;

@Injectable()
export class InstanceApplicationService implements OnModuleDestroy {
  private server: Server | null = null;
  private readonly pendingHostEliminations = new Map<string, NodeJS.Timeout>();
  private readonly pendingCountdownCompletions = new Map<string, NodeJS.Timeout>();
  private readonly pendingPlayerDisconnects = new Map<string, NodeJS.Timeout>();

  onModuleDestroy(): void {
    for (const timer of this.pendingHostEliminations.values()) {
      clearTimeout(timer);
    }
    this.pendingHostEliminations.clear();
    for (const timer of this.pendingCountdownCompletions.values()) {
      clearTimeout(timer);
    }
    this.pendingCountdownCompletions.clear();
    for (const timer of this.pendingPlayerDisconnects.values()) {
      clearTimeout(timer);
    }
    this.pendingPlayerDisconnects.clear();
  }

  private clearCountdownCompletionTimer(instanceId: string): void {
    const existing = this.pendingCountdownCompletions.get(instanceId);
    if (existing) {
      clearTimeout(existing);
      this.pendingCountdownCompletions.delete(instanceId);
    }
  }

  private scheduleCountdownCompletion(instanceId: string, countdownEndsAt: string): void {
    this.clearCountdownCompletionTimer(instanceId);
    const delayMs = Math.max(0, new Date(countdownEndsAt).getTime() - Date.now());
    const timer = setTimeout(() => {
      this.pendingCountdownCompletions.delete(instanceId);
      void this.completeDueCountdown(instanceId);
    }, delayMs);
    this.pendingCountdownCompletions.set(instanceId, timer);
  }

  private async completeDueCountdown(instanceId: string): Promise<void> {
    try {
      const current = await this.instanceService.getInstanceById(instanceId).catch(() => null);
      if (!current || current.status !== 'countdown') {
        return;
      }
      await this.instanceService.completeCountdownByScheduler({
        instanceId,
        expectedVersion: current.version,
      });
    } catch (error) {
      this.logger.warn({
        event: 'instance_exact_countdown_completion_failed',
        instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private buildPlayerDisconnectKey(instanceId: string, userId: string): string {
    return `${instanceId}:${userId}`;
  }

  private cancelPlayerDisconnectTimer(instanceId: string, userId: string): void {
    const key = this.buildPlayerDisconnectKey(instanceId, userId);
    const existing = this.pendingPlayerDisconnects.get(key);
    if (existing) {
      clearTimeout(existing);
      this.pendingPlayerDisconnects.delete(key);
    }
  }

  constructor(
    private readonly instanceService: InstanceService,
    private readonly mapper: InstanceResponseMapper,
    @Inject(INSTANCE_DOMAIN_EVENT_BUS)
    private readonly eventBus: InstanceDomainEventBusPort,
    @Inject(SOCKET_CONNECTION_REGISTRY_PORT)
    private readonly socketConnectionRegistry: SocketConnectionRegistryPort,
    @InjectPinoLogger(InstanceApplicationService.name)
    private readonly logger: PinoLogger,
    private readonly attemptApplicationService: AttemptApplicationService,
    @Optional()
    private readonly entitlementService?: EntitlementService,
  ) {
    this.subscribeToDomainEvents();
  }

  setServer(server: Server): void {
    this.server = server;
  }

  async getActiveRoomSocketCount(instanceId: string): Promise<number> {
    const nsp = this.getNamespace();
    if (!nsp) return 0;
    if (typeof nsp.in === 'function') {
      const roomScope = nsp.in(instanceId);
      if (typeof roomScope?.fetchSockets === 'function') {
        const sockets = await roomScope.fetchSockets();
        return sockets.length;
      }
    }
    const adapter = (nsp as unknown as { adapter?: { rooms?: Map<string, Set<string>> } }).adapter;
    if (adapter?.rooms) {
      const room = adapter.rooms.get(instanceId);
      return room ? room.size : 0;
    }
    return 0;
  }

  private getNamespace(): Server | import('socket.io').Namespace | null {
    if (!this.server) return null;
    const maybeRoot = this.server as Server & {
      of?: (name: string) => import('socket.io').Namespace;
    };
    return typeof maybeRoot.of === 'function' ? maybeRoot.of('/instances') : this.server;
  }

  private broadcastToNamespace(event: string, data: Record<string, unknown>): void {
    const nsp = this.getNamespace();
    nsp?.emit(event, data);
  }

  private subscribeToDomainEvents(): void {
    this.eventBus.subscribe((event) => {
      if (event instanceof InstanceCreatedEvent) {
        this.onInstanceCreated(event);
      } else if (event instanceof PlayerJoinedEvent) {
        void this.onPlayerJoined(event);
      } else if (event instanceof PlayerAttemptStartedEvent) {
        this.onPlayerAttemptStarted(event);
      } else if (event instanceof PlayerXpEarnedEvent) {
        this.onPlayerXpEarned(event);
      } else if (event instanceof PlayerFinishedEvent) {
        this.onPlayerFinished(event);
      } else if (event instanceof PlayerDisconnectedEvent) {
        void this.onPlayerDisconnected(event);
      } else if (event instanceof PlayerAnsweredEvent) {
        this.onPlayerAnswered(event);
      } else if (event instanceof InstanceStartedEvent) {
        this.onInstanceStarted(event);
      } else if (event instanceof InstanceClosedEvent) {
        this.onInstanceClosed(event);
      } else if (event instanceof InstanceFinishedEvent) {
        void this.onInstanceFinished(event);
      } else if (event instanceof CountdownStartedEvent) {
        this.onCountdownStarted(event);
      } else if (event instanceof CountdownCancelledEvent) {
        this.onCountdownCancelled(event);
      } else if (event instanceof CountdownCompletedEvent) {
        this.onCountdownCompleted(event);
      }
    });
  }

  async createInstance(params: {
    quizId: string;
    user: JwtPayload;
    maxPlayers: number | null;
  }): Promise<{ instanceId: string; hostUserId: string }> {
    let effectiveMaxPlayers = params.maxPlayers;

    if (this.entitlementService) {
      const { limits } = await this.entitlementService.getUserEntitlement(params.user.sub);
      effectiveMaxPlayers = params.maxPlayers ?? limits.maxLiveRoomPlayers;
      if (effectiveMaxPlayers > limits.maxLiveRoomPlayers) {
        throw new VipRequiredLargeRoomError(limits.maxLiveRoomPlayers, effectiveMaxPlayers);
      }
    }

    return this.instanceService.createInstance({
      ...params,
      maxPlayers: effectiveMaxPlayers,
    });
  }

  async joinInstance(instanceId: string, user: JwtPayload): Promise<{ message: string }> {
    return this.instanceService.joinInstance(instanceId, user);
  }

  async startInstance(instanceId: string, user: JwtPayload): Promise<{ message: string }> {
    return this.instanceService.startInstance(instanceId, user);
  }

  async startCountdownForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<StartCountdownResponseDto> {
    try {
      const result = await this.instanceService.startCountdown(instanceId, user);
      this.scheduleCountdownCompletion(result.instanceId, result.countdownEndsAt);
      return {
        instanceId: result.instanceId,
        status: result.status,
        countdownStartedAt: result.countdownStartedAt,
        countdownEndsAt: result.countdownEndsAt,
      };
    } catch (error) {
      if (error instanceof InstanceCountdownAlreadyStartedError) {
        // Idempotent retry — return the existing countdown anchor so
        // the host's double-click is a no-op rather than an error.
        const instance = await this.instanceService.getInstanceById(instanceId);
        if (instance.status === 'countdown' && instance.countdownStartedAt) {
          const endsAt = new Date(
            new Date(instance.countdownStartedAt).getTime() + InstanceService.COUNTDOWN_DURATION_MS,
          ).toISOString();
          this.scheduleCountdownCompletion(instanceId, endsAt);
          return {
            instanceId,
            status: 'countdown',
            countdownStartedAt: instance.countdownStartedAt,
            countdownEndsAt: endsAt,
          };
        }
      }
      throw error;
    }
  }

  async cancelCountdownForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<{ message: string }> {
    this.clearCountdownCompletionTimer(instanceId);
    return this.instanceService.cancelCountdown(instanceId, user, 'host_cancelled');
  }
  logCountdownIdempotencyKey(params: {
    instanceId: string;
    userId: string;
    idempotencyKey: string;
  }): void {
    this.logger.debug({
      event: 'instance_countdown_idempotency_key_seen',
      instanceId: params.instanceId,
      userId: params.userId,
      keyPrefix: params.idempotencyKey.slice(0, 12),
    });
  }

  async createInstanceForController(params: {
    quizId: string;
    user: JwtPayload;
    maxPlayers: number | null;
  }): Promise<CreateInstanceResponseDto> {
    const result = await this.instanceService.createInstance(params);
    return {
      instanceId: result.instanceId,
      message: 'Instance created successfully',
    };
  }

  async joinInstanceForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<JoinInstanceResponseDto> {
    const result = await this.instanceService.joinInstance(instanceId, user);
    return result;
  }

  async startInstanceForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<StartInstanceResponseDto> {
    this.clearCountdownCompletionTimer(instanceId);
    try {
      const result = await this.instanceService.startInstance(instanceId, user);
      return result;
    } catch (error) {
      if (error instanceof InstanceAlreadyStartedError) {
        return { message: 'Instance already started' };
      }
      throw error;
    }
  }

  async closeInstanceForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<CloseInstanceResponseDto> {
    this.clearCountdownCompletionTimer(instanceId);
    return this.instanceService.closeInstance(instanceId, user);
  }

  async leaveInstanceForController(
    instanceId: string,
    user: JwtPayload,
  ): Promise<{ message: string }> {
    const instance = await this.instanceService.getInstanceById(instanceId);
    this.cancelPlayerDisconnectTimer(instanceId, user.sub);

    if (
      instance.hostUserId === user.sub &&
      (instance.status === 'open' || instance.status === 'countdown')
    ) {
      this.clearCountdownCompletionTimer(instanceId);
      await this.instanceService.eliminateInstance(instanceId, user.sub);
      return { message: 'Left instance and closed room' };
    }

    if (instance.status === 'closed' || instance.status === 'finished') {
      return { message: 'Instance is already terminal' };
    }

    const existingPlayer = await this.instanceService
      .getPlayerByUserAndInstance({ instanceId, userId: user.sub })
      .catch(() => null);
    if (!existingPlayer) {
      return { message: 'Not a member of this instance' };
    }
    if (existingPlayer.status === 'finished') {
      return { message: 'Player has already finished' };
    }

    if (instance.status === 'running') {
      await this.instanceService.completePlayerAttemptIfStarted(instanceId, user.sub);
    }

    await this.instanceService.leaveInstancePlayer({
      instanceId,
      userId: user.sub,
    });

    const nowIso = new Date().toISOString();
    this.eventBus.emitPlayerDisconnected(
      new PlayerDisconnectedEvent(instanceId, user.sub, 'http-leave', nowIso),
    );

    if (instance.status === 'running') {
      await this.instanceService.finishIfAllActivePlayersDone(instanceId);
    }

    return { message: 'Left instance successfully' };
  }

  async getInstanceByIdForController(instanceId: string): Promise<InstanceDetailResponseDto> {
    let row = await this.instanceService.getInstanceById(instanceId);

    if (row.status === 'open' || row.status === 'countdown') {
      const hostPlayer = await this.instanceService.getPlayerByUserAndInstance({
        instanceId,
        userId: row.hostUserId,
      });
      if (!hostPlayer || hostPlayer.status === 'disconnected') {
        await this.instanceService.eliminateInstance(instanceId, row.hostUserId);
        const updated = await this.instanceService.getInstanceById(instanceId);
        if (updated) {
          row = updated;
        }
      }
    }

    if (row.status === 'countdown' && row.countdownStartedAt) {
      const countdownEndsAtMs =
        new Date(row.countdownStartedAt).getTime() + InstanceService.COUNTDOWN_DURATION_MS;
      if (!Number.isNaN(countdownEndsAtMs) && Date.now() >= countdownEndsAtMs) {
        this.clearCountdownCompletionTimer(instanceId);
        const completion = await this.instanceService.completeCountdownByScheduler({
          instanceId,
          expectedVersion: row.version,
        });
        if (completion.completed) {
          const updated = await this.instanceService.getInstanceById(instanceId);
          if (updated) {
            row = updated;
          }
        }
      }
    }

    const playersPage = await this.instanceService.listInstancePlayers(instanceId, { limit: 100 });

    // Authoritative server-side battle completion checks MUST run before
    // abandonment checks so expired or completed battles become 'finished'
    // instead of being erroneously abandoned ('closed').
    if (row.status === 'running') {
      const startedAtMs = row.startedAt ? new Date(row.startedAt).getTime() : NaN;
      const isDurationExpired =
        !Number.isNaN(startedAtMs) &&
        typeof row.durationMs === 'number' &&
        row.durationMs > 0 &&
        Date.now() >= startedAtMs + row.durationMs;

      const activePlayers = playersPage.items.filter((p) => p.status !== 'disconnected');
      const allActivePlayersFinished =
        activePlayers.length > 0 && activePlayers.every((p) => p.status === 'finished');

      if (isDurationExpired || allActivePlayersFinished) {
        const reason = allActivePlayersFinished ? 'all_players_finished' : 'timeout';
        const finishResult = await this.instanceService.finishInstance(instanceId, reason);
        if (finishResult.finished) {
          const updated = await this.instanceService.getInstanceById(instanceId);
          if (updated) {
            row = updated;
          }
        }
      }
    }

    return this.mapper.toInstanceDetailResponse(
      row,
      playersPage.items.map((p) => this.mapper.toInstancePlayerResponse(p)),
    );
  }

  async listInstancesForController(params: {
    limit: number;
    cursor?: import('../domain/ports').InstanceCursorPayload | null;
    filters?: {
      status?: string;
      difficulty?: string;
      quizId?: string;
      creatorId?: string;
    };
  }): Promise<InstanceListResponseDto> {
    const result = await this.instanceService.listInstances(params);
    const items = await Promise.all(
      result.rows.map(async (row) => {
        let activeCount: number | undefined;
        if (this.server) {
          activeCount = await this.getActiveRoomSocketCount(row.instanceId);
        }
        return this.mapper.toInstanceListItemResponse(row, activeCount);
      }),
    );

    return {
      items,
      pagination: {
        limit: result.limit,
        hasNextPage: result.hasNextPage,
        nextCursor: result.nextCursor,
      },
    };
  }

  async listInstancePlayersForController(params: {
    instanceId: string;
    limit: number;
    cursor?: { joinedAt: string; instancePlayerId: string } | null;
  }): Promise<InstancePlayersResponseDto> {
    const { items, hasNextPage, nextCursor } = await this.instanceService.listInstancePlayers(
      params.instanceId,
      { limit: params.limit, cursor: params.cursor ?? null },
    );
    return {
      items: items.map((p) => this.mapper.toInstancePlayerResponse(p)),
      pagination: {
        limit: params.limit,
        hasNextPage,
        nextCursor,
      },
    };
  }

  async getLeaderboardForController(params: {
    instanceId: string;
    limit: number;
    cursor?: LeaderboardCursorPayload | null;
  }): Promise<InstanceLeaderboardResponseDto> {
    const { items, hasNextPage } = await this.instanceService.getLeaderboard(params);

    const lastItem = items.at(-1);
    const nextCursor =
      hasNextPage && lastItem
        ? encodeBase64JsonCursor({
            rank: lastItem.rank,
            instancePlayerId: lastItem.instancePlayerId,
          })
        : null;

    return {
      items: items.map((entry) => this.mapper.toLeaderboardEntryResponse(entry)),
      pagination: {
        limit: params.limit,
        hasNextPage,
        nextCursor,
      },
    };
  }

  async isExistingInstanceMember(instanceId: string, userId: string): Promise<boolean> {
    const existing = await this.instanceService
      .getPlayerByUserAndInstance({ instanceId, userId })
      .catch(() => null);
    return existing !== null;
  }

  handlePlayerJoinedSocket(params: {
    socketId: string;
    instanceId: string;
    user: JwtPayload;
    isHost?: boolean;
  }): void {
    if (!params.user?.sub) {
      this.logger.warn({
        event: 'socket_connection_registry_join_refused',
        reason: 'missing_jwt_sub',
        socketId: params.socketId,
        instanceId: params.instanceId,
      });
      return;
    }

    if (params.isHost) {
      const pending = this.pendingHostEliminations.get(params.instanceId);
      if (pending) {
        clearTimeout(pending);
        this.pendingHostEliminations.delete(params.instanceId);
        this.logger.info({
          event: 'host_elimination_timer_cancelled',
          instanceId: params.instanceId,
          userId: params.user.sub,
        });
      }
    }

    this.cancelPlayerDisconnectTimer(params.instanceId, params.user.sub);

    void this.socketConnectionRegistry.record(params.socketId, {
      instanceId: params.instanceId,
      userId: params.user.sub,
    });
  }

  async handlePlayerLeftSocket(params: {
    socketId: string;
    instanceId: string;
    userId?: string;
    isExplicitLeave?: boolean;
  }): Promise<void> {
    let meta: { instanceId: string; userId: string } | null = null;
    let consumeFailed = false;
    try {
      meta = await this.socketConnectionRegistry.consume(params.socketId);
    } catch (error) {
      consumeFailed = true;
      this.logger.error({
        event: 'socket_consume_failed',
        socketId: params.socketId,
        instanceId: params.instanceId,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    // For implicit disconnects, a clean null from GETDEL means this socket was
    // already handled (e.g., by an explicit leave_instance or duplicate disconnect).
    if (!meta && !consumeFailed && params.isExplicitLeave === false) {
      return;
    }

    const effectiveInstanceId = meta?.instanceId || params.instanceId;
    const effectiveUserId = meta?.userId || params.userId;
    if (!effectiveInstanceId || !effectiveUserId) return;

    const instance = await this.instanceService
      .getInstanceById(effectiveInstanceId)
      .catch(() => null);

    this.logger.info({
      event: 'handle_player_left_socket_check',
      effectiveInstanceId,
      effectiveUserId,
      instanceHostUserId: instance?.hostUserId,
      instanceStatus: instance?.status,
      isExplicitLeave: params.isExplicitLeave,
    });

    if (
      instance &&
      instance.hostUserId === effectiveUserId &&
      (instance.status === 'open' || instance.status === 'countdown')
    ) {
      const pending = this.pendingHostEliminations.get(effectiveInstanceId);
      if (pending) {
        clearTimeout(pending);
        this.pendingHostEliminations.delete(effectiveInstanceId);
      }

      if (params.isExplicitLeave !== false) {
        await this.instanceService.eliminateInstance(effectiveInstanceId, effectiveUserId);
        return;
      }

      // Host socket disconnected (e.g. page refresh / temporary connection loss).
      // Give a 20-second grace period before eliminating the room.
      const timer = setTimeout(() => {
        this.pendingHostEliminations.delete(effectiveInstanceId);
        void (async () => {
          try {
            const currentInstance = await this.instanceService
              .getInstanceById(effectiveInstanceId)
              .catch(() => null);
            if (
              currentInstance &&
              currentInstance.hostUserId === effectiveUserId &&
              (currentInstance.status === 'open' || currentInstance.status === 'countdown')
            ) {
              this.logger.info({
                event: 'host_disconnect_grace_period_expired_eliminating',
                effectiveInstanceId,
                effectiveUserId,
              });
              await this.instanceService.eliminateInstance(effectiveInstanceId, effectiveUserId);
            }
          } catch (err) {
            this.logger.error({
              event: 'host_disconnect_elimination_failed',
              effectiveInstanceId,
              err,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })();
      }, HOST_DISCONNECT_GRACE_PERIOD_MS);
      this.pendingHostEliminations.set(effectiveInstanceId, timer);
      return;
    }

    if (!instance || instance.status === 'closed' || instance.status === 'finished') {
      return;
    }

    if (instance.status === 'running') {
      const existingPlayer = await this.instanceService
        .getPlayerByUserAndInstance({
          instanceId: effectiveInstanceId,
          userId: effectiveUserId,
        })
        .catch(() => null);

      if (existingPlayer?.status === 'finished') {
        return;
      }

      if (params.isExplicitLeave === false) {
        // Give mid-battle disconnects a reconnect grace window so page refreshes
        // do not drop players, while permanently closed tabs eventually release
        // waiting teammates and score partial answers.
        this.cancelPlayerDisconnectTimer(effectiveInstanceId, effectiveUserId);
        const disconnectKey = this.buildPlayerDisconnectKey(effectiveInstanceId, effectiveUserId);
        const timer = setTimeout(() => {
          this.pendingPlayerDisconnects.delete(disconnectKey);
          void this.handleExpiredPlayerReconnect(
            effectiveInstanceId,
            effectiveUserId,
            params.socketId,
          );
        }, PLAYER_RECONNECT_GRACE_PERIOD_MS);
        this.pendingPlayerDisconnects.set(disconnectKey, timer);
        return;
      }

      await this.instanceService.completePlayerAttemptIfStarted(
        effectiveInstanceId,
        effectiveUserId,
      );
    }

    const nowIso = new Date().toISOString();

    try {
      await this.instanceService.leaveInstancePlayer({
        instanceId: effectiveInstanceId,
        userId: effectiveUserId,
      });
    } catch (err) {
      this.logger.warn({
        event: 'instance_player_disconnect_db_update_failed',
        instanceId: effectiveInstanceId,
        userId: effectiveUserId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    this.eventBus.emitPlayerDisconnected(
      new PlayerDisconnectedEvent(effectiveInstanceId, effectiveUserId, params.socketId, nowIso),
    );

    if (instance.status === 'running') {
      await this.instanceService.finishIfAllActivePlayersDone(effectiveInstanceId);
    }
  }

  async handleJoinInstanceSocket(
    instanceId: string,
    _user: JwtPayload,
  ): Promise<{ status: string; quizTitle: string }> {
    const instance = await this.instanceService.getInstanceById(instanceId);
    return { status: instance.status, quizTitle: instance.quizTitle };
  }

  async handleStartGameSocket(instanceId: string, user: JwtPayload): Promise<boolean> {
    return this.instanceService.isHost(instanceId, user.sub);
  }

  async handleQuestionRevealedSocket(
    data: { instanceId: string; questionNumber: number; totalQuestions: number },
    user: JwtPayload,
  ): Promise<boolean> {
    return this.instanceService.isHost(data.instanceId, user.sub);
  }

  async handleUpdateLeaderboardSocket(instanceId: string, user: JwtPayload): Promise<boolean> {
    return this.instanceService.isHost(instanceId, user.sub);
  }

  async handleEndGameSocket(instanceId: string, user: JwtPayload): Promise<boolean> {
    const isHost = await this.instanceService.isHost(instanceId, user.sub);
    if (!isHost) return false;
    await this.instanceService.finishInstance(instanceId, 'host_ended');
    return true;
  }

  async handlePlayerFinishedSocket(
    instanceId: string,
    user: JwtPayload,
    attemptId?: string | null,
  ): Promise<{ marked: boolean; allFinished: boolean }> {
    return this.instanceService.markPlayerFinished(instanceId, user.sub, attemptId);
  }

  async finishPlayerForController(
    instanceId: string,
    user: JwtPayload,
    attemptId?: string | null,
  ): Promise<{ marked: boolean; allFinished: boolean; status: string }> {
    const res = await this.instanceService.markPlayerFinished(instanceId, user.sub, attemptId);
    const instance = await this.instanceService.getInstanceById(instanceId);
    return {
      marked: res.marked,
      allFinished: res.allFinished,
      status: instance?.status ?? 'running',
    };
  }

  async restorePlayerOnReconnect(instanceId: string, userId: string): Promise<void> {
    this.cancelPlayerDisconnectTimer(instanceId, userId);
    await this.instanceService.restorePlayerIfDisconnected(instanceId, userId);
  }

  private async handleExpiredPlayerReconnect(
    instanceId: string,
    userId: string,
    socketId: string,
  ): Promise<void> {
    try {
      const currentInstance = await this.instanceService
        .getInstanceById(instanceId)
        .catch(() => null);
      if (!currentInstance || currentInstance.status !== 'running') {
        return;
      }
      const currentPlayer = await this.instanceService
        .getPlayerByUserAndInstance({ instanceId, userId })
        .catch(() => null);
      if (
        !currentPlayer ||
        currentPlayer.status === 'finished' ||
        currentPlayer.status === 'disconnected'
      ) {
        return;
      }

      await this.instanceService.completePlayerAttemptIfStarted(instanceId, userId);
      await this.instanceService.leaveInstancePlayer({ instanceId, userId });

      const nowIso = new Date().toISOString();
      this.eventBus.emitPlayerDisconnected(
        new PlayerDisconnectedEvent(instanceId, userId, socketId, nowIso),
      );
      await this.instanceService.finishIfAllActivePlayersDone(instanceId);
    } catch (error) {
      this.logger.warn({
        event: 'instance_player_reconnect_timeout_failed',
        instanceId,
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async handleAnswerSubmittedSocket(
    data: {
      instanceId: string;
      questionId: string;
      selectedOptionId: string | null;
      timeTakenMs: number;
    },
    user: JwtPayload,
  ): Promise<{
    accepted: boolean;
    reason?: string;
    attemptId: string;
  }> {
    const player = await this.instanceService.getPlayerByUserAndInstance({
      instanceId: data.instanceId,
      userId: user.sub,
    });

    if (!player) {
      return { accepted: false, reason: 'NOT_IN_INSTANCE', attemptId: '' };
    }

    if (!player.attemptId) {
      return { accepted: false, reason: 'ATTEMPT_NOT_READY', attemptId: '' };
    }

    const instance = await this.instanceService.getInstanceById(data.instanceId);
    if (instance.status !== 'running') {
      return { accepted: false, reason: 'INSTANCE_NOT_RUNNING', attemptId: player.attemptId };
    }

    await this.attemptApplicationService.submitAnswer(
      player.attemptId,
      data.questionId,
      data.selectedOptionId,
      data.timeTakenMs,
      user,
    );

    const nowIso = new Date().toISOString();
    this.eventBus.emitPlayerAnswered(
      new PlayerAnsweredEvent(
        data.instanceId,
        user.sub,
        player.attemptId,
        data.questionId,
        data.selectedOptionId,
        data.timeTakenMs,
        null,
        nowIso,
      ),
    );

    return {
      accepted: true,
      attemptId: player.attemptId,
    };
  }

  private emitToRoom(room: string, event: string, data: Record<string, unknown>): void {
    const nsp = this.getNamespace();
    nsp?.to(room).emit(event, data);
  }

  private onInstanceCreated(event: InstanceCreatedEvent): void {
    this.logger.debug({
      event: 'socket_instance_created',
      instanceId: event.instanceId,
    });
    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_CREATED, {
      instanceId: event.instanceId,
      quizVersionId: event.quizVersionId,
      hostUserId: event.hostUserId,
      status: 'open',
    });
  }

  private async onPlayerJoined(event: PlayerJoinedEvent): Promise<void> {
    const at = event.timestamp.toISOString();
    let playerProfile: import('../domain/ports').InstancePlayerWithProfile | null = null;
    try {
      playerProfile = await this.instanceService.getPlayerWithProfile(
        event.instanceId,
        event.userId,
      );
    } catch {
      // fallback to defaults
    }

    const payload = {
      instanceId: event.instanceId,
      userId: event.userId,
      totalPlayers: event.totalPlayers,
      timestamp: at,
      at,
      eventSequence: Date.now(),
      player: {
        id: event.userId,
        userId: event.userId,
        username: playerProfile?.username ?? 'Player',
        displayName: playerProfile?.displayName ?? playerProfile?.username ?? 'Player',
        avatarUrl: playerProfile?.avatarUrl ?? null,
        joinedAt: playerProfile?.joinedAt ?? at,
      },
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.PLAYER_JOINED, payload);

    const activeCount = await this.getActiveRoomSocketCount(event.instanceId);
    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_PLAYER_COUNT_UPDATED, {
      instanceId: event.instanceId,
      playerCount: activeCount > 0 ? activeCount : event.totalPlayers,
      status: 'open',
    });
  }

  private onPlayerAttemptStarted(event: PlayerAttemptStartedEvent): void {
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.PLAYER_ATTEMPT_STARTED, {
      userId: event.userId,
      attemptId: event.attemptId,
      timestamp: event.timestamp.toISOString(),
    });
  }

  private onPlayerXpEarned(event: PlayerXpEarnedEvent): void {
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.XP_EARNED, {
      userId: event.userId,
      xpEarned: event.xpEarned,
      newAllTimeXp: event.newAllTimeXp,
      timestamp: event.timestamp.toISOString(),
    });
  }

  private onPlayerFinished(event: PlayerFinishedEvent): void {
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.PLAYER_FINISHED, {
      userId: event.userId,
      timestamp: event.timestamp.toISOString(),
    });
  }

  private async onPlayerDisconnected(event: PlayerDisconnectedEvent): Promise<void> {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      socketId: event.socketId,
      userId: event.userId,
      playerId: event.userId,
      eventSequence: Date.now(),
      timestamp: at,
      at,
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.PLAYER_LEFT, payload);

    const activeCount = await this.getActiveRoomSocketCount(event.instanceId);
    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_PLAYER_COUNT_UPDATED, {
      instanceId: event.instanceId,
      playerCount: activeCount,
    });
  }

  private onPlayerAnswered(event: PlayerAnsweredEvent): void {
    const at = event.timestamp.toISOString();
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.PLAYER_ANSWERED, {
      instanceId: event.instanceId,
      userId: event.userId,
      attemptId: event.attemptId,
      questionId: event.questionId,
      eventSequence: Date.now(),
      timestamp: at,
      at,
    });
  }

  private onInstanceStarted(event: InstanceStartedEvent): void {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      startedBy: event.hostUserId,
      eventSequence: Date.now(),
      timestamp: at,
      at,
      status: 'running',
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.INSTANCE_STARTED, payload);
  }

  private onInstanceClosed(event: InstanceClosedEvent): void {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      eventSequence: Date.now(),
      timestamp: at,
      at,
      status: 'closed',
      reason: 'host_left',
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.INSTANCE_CLOSED, payload);

    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_CLOSED, payload);
    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_PLAYER_COUNT_UPDATED, {
      instanceId: event.instanceId,
      playerCount: 0,
      status: 'closed',
    });
  }

  private async onInstanceFinished(event: InstanceFinishedEvent): Promise<void> {
    const at = event.timestamp.toISOString();
    const nowSeq = Date.now();
    let finalEntries: Array<{
      playerId: string;
      displayName: string;
      avatarUrl?: string;
      score: number;
      rank: number;
      answeredCount: number;
      correctCount: number;
      timeTakenMs: number | null;
      lastAwardedAt: null;
      eventSequence: number;
    }> = [];

    try {
      const lb = await this.instanceService.getLeaderboard({
        instanceId: event.instanceId,
        limit: 100,
      });
      finalEntries = lb.items.map((item) => ({
        playerId: item.userId,
        displayName: item.displayName || item.username || 'Player',
        avatarUrl: item.avatarUrl ?? undefined,
        score: Math.round(item.scorePercent ?? 0),
        rank: item.rank,
        answeredCount: item.answeredCount ?? item.correctCount ?? 0,
        correctCount: item.correctCount ?? 0,
        timeTakenMs: item.timeTakenMs ?? null,
        lastAwardedAt: null,
        eventSequence: nowSeq,
      }));
    } catch {
      // Fallback to empty standings if leaderboard query fails
    }

    const finalLeaderboard = {
      instanceId: event.instanceId,
      entries: finalEntries,
      winnerPlayerId: finalEntries[0]?.playerId ?? '',
      closedAt: at,
      totalQuestions: 0,
    };

    const payload = {
      instanceId: event.instanceId,
      eventSequence: nowSeq,
      emittedAt: at,
      payloadVersion: 1,
      timestamp: at,
      at,
      status: 'finished',
      closedAt: at,
      reason: event.reason === 'timeout' ? 'timeout' : 'normal',
      finalLeaderboard,
    };

    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.INSTANCE_FINAL_LEADERBOARD, {
      instanceId: event.instanceId,
      eventSequence: nowSeq,
      emittedAt: at,
      payloadVersion: 1,
      data: finalLeaderboard,
    });
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.INSTANCE_FINISHED, payload);
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.INSTANCE_CLOSED, payload);

    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_CLOSED, payload);
    this.broadcastToNamespace(INSTANCE_WS_EVENTS.INSTANCE_PLAYER_COUNT_UPDATED, {
      instanceId: event.instanceId,
      playerCount: 0,
      status: 'finished',
    });
  }

  private onCountdownStarted(event: CountdownStartedEvent): void {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      startedBy: event.hostUserId,
      countdownStartedAt: event.countdownStartedAt,
      countdownEndsAt: event.countdownEndsAt,
      eventSequence: Date.now(),
      timestamp: at,
      at,
      status: 'countdown',
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.COUNTDOWN_STARTED, payload);
  }

  private onCountdownCancelled(event: CountdownCancelledEvent): void {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      cancelledBy: event.hostUserId,
      reason: event.reason,
      eventSequence: Date.now(),
      timestamp: at,
      at,
      status: 'open',
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.COUNTDOWN_CANCELLED, payload);
  }

  private onCountdownCompleted(event: CountdownCompletedEvent): void {
    const at = event.timestamp.toISOString();
    const payload = {
      instanceId: event.instanceId,
      startedAt: event.startedAt,
      eventSequence: Date.now(),
      timestamp: at,
      at,
      status: 'running',
    };
    this.emitToRoom(event.instanceId, INSTANCE_WS_EVENTS.COUNTDOWN_COMPLETED, payload);
  }
}
