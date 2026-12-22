import { InstanceApplicationService } from './instance.application.service';
import { InstanceService } from '../domain/instance.service';
import { InstanceResponseMapper } from '../mappers/instance-response.mapper';
import type { InstanceDomainEventBusPort } from '../domain/events';
import type { SocketConnectionRegistryPort } from '../domain/ports';
import { AttemptApplicationService } from '@/modules/attempt/application/attempt.application.service';
import { VipRequiredLargeRoomError } from '@/modules/vip/domain/errors/vip-domain.errors';
import { PLAN_LIMITS } from '@/modules/vip/vip.constants';
import { PinoLogger } from 'nestjs-pino';

import type { EntitlementService } from '@/modules/vip/application/entitlement.service';

describe('InstanceApplicationService', () => {
  let service: InstanceApplicationService;
  let mockInstanceService: Partial<InstanceService>;
  let mockMapper: Partial<InstanceResponseMapper>;
  let mockEventBus: Partial<InstanceDomainEventBusPort>;
  let mockSocketRegistry: Partial<SocketConnectionRegistryPort>;
  let mockAttemptAppService: Partial<AttemptApplicationService>;
  let mockLogger: {
    debug: jest.Mock;
    info: jest.Mock;
    warn: jest.Mock;
    error: jest.Mock;
  };

  beforeEach(() => {
    mockInstanceService = {
      getPlayerByUserAndInstance: jest.fn().mockResolvedValue({ status: 'active' }),
      getInstanceById: jest.fn(),
      countPlayers: jest.fn().mockResolvedValue(0),
      leaveInstancePlayer: jest.fn().mockResolvedValue(undefined),
      eliminateInstance: jest.fn().mockResolvedValue(undefined),
    };
    mockMapper = {};
    mockEventBus = {
      emitPlayerAnswered: jest.fn(),
      emitPlayerDisconnected: jest.fn(),
      subscribe: jest.fn().mockReturnValue(jest.fn()),
    };
    mockSocketRegistry = { consume: jest.fn(), record: jest.fn() };
    mockAttemptAppService = { submitAnswer: jest.fn() };
    mockLogger = {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    };

    service = new InstanceApplicationService(
      mockInstanceService as InstanceService,
      mockMapper as InstanceResponseMapper,
      mockEventBus as InstanceDomainEventBusPort,
      mockSocketRegistry as SocketConnectionRegistryPort,
      mockLogger as unknown as PinoLogger,
      mockAttemptAppService as AttemptApplicationService,
    );
  });

  describe('handleAnswerSubmittedSocket', () => {
    const user = { sub: 'user-1', role: 'user' } as never;
    const data = {
      instanceId: 'inst-1',
      questionId: 'q-1',
      selectedOptionId: 'opt-1',
      timeTakenMs: 5000,
    };

    it('returns NOT_IN_INSTANCE when player not in instance', async () => {
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue(null);

      const result = await service.handleAnswerSubmittedSocket(data, user);

      expect(result.accepted).toBe(false);
      expect(result.reason).toBe('NOT_IN_INSTANCE');
      expect(result.attemptId).toBe('');
    });

    it('returns ATTEMPT_NOT_READY when player has no attemptId', async () => {
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue({
        instancePlayerId: 'p-1',
        attemptId: null,
      });

      const result = await service.handleAnswerSubmittedSocket(data, user);

      expect(result.accepted).toBe(false);
      expect(result.reason).toBe('ATTEMPT_NOT_READY');
      expect(result.attemptId).toBe('');
    });

    it('returns INSTANCE_NOT_RUNNING when instance is not running', async () => {
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue({
        instancePlayerId: 'p-1',
        attemptId: 'att-1',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        status: 'countdown',
      });

      const result = await service.handleAnswerSubmittedSocket(data, user);

      expect(result.accepted).toBe(false);
      expect(result.reason).toBe('INSTANCE_NOT_RUNNING');
      expect(result.attemptId).toBe('att-1');
    });

    it('accepts answer and returns attemptId when player is valid and instance is running', async () => {
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue({
        instancePlayerId: 'p-1',
        attemptId: 'att-1',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        status: 'running',
      });
      (mockAttemptAppService.submitAnswer as jest.Mock).mockResolvedValue({});

      const result = await service.handleAnswerSubmittedSocket(data, user);

      expect(result.accepted).toBe(true);
      expect(result.attemptId).toBe('att-1');
      expect(mockAttemptAppService.submitAnswer).toHaveBeenCalledWith(
        'att-1',
        'q-1',
        'opt-1',
        5000,
        user,
      );
      expect(mockEventBus.emitPlayerAnswered).toHaveBeenCalled();
    });
  });

  describe('handlePlayerJoinedSocket', () => {
    it('returns instance status and quiz title', async () => {
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        status: 'open',
        quizTitle: 'Test Quiz',
      });

      const result = await service.handleJoinInstanceSocket('inst-1', {} as never);

      expect(result.status).toBe('open');
      expect(result.quizTitle).toBe('Test Quiz');
    });
  });

  describe('notifyHostPlayerDisconnected (via handlePlayerLeftSocket)', () => {
    it('logs error when consume fails', async () => {
      const error = new Error('Redis connection failed');
      (mockSocketRegistry.consume as jest.Mock).mockRejectedValue(error);

      await service.handlePlayerLeftSocket({ socketId: 'sock-1', instanceId: 'inst-1' });

      const errorCall = mockLogger.error.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
      expect(errorCall?.['event']).toBe('socket_consume_failed');
      expect(errorCall?.['error']).toBe('Redis connection failed');
    });

    it('returns early when no meta found', async () => {
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue(null);

      await service.handlePlayerLeftSocket({ socketId: 'sock-1', instanceId: 'inst-1' });

      expect(mockEventBus.emitPlayerAnswered).not.toHaveBeenCalled();
    });

    it('marks player as disconnected and notifies host when meta is found', async () => {
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-1',
        userId: 'user-1',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        hostUserId: 'host-1',
      });

      await service.handlePlayerLeftSocket({ socketId: 'sock-1', instanceId: 'inst-1' });

      expect(mockInstanceService.leaveInstancePlayer).toHaveBeenCalledWith({
        instanceId: 'inst-1',
        userId: 'user-1',
      });
    });
  });

  describe('real-time active socket count & listInstancesForController', () => {
    it('returns 0 when server is not set', async () => {
      await expect(service.getActiveRoomSocketCount('inst-1')).resolves.toBe(0);
    });

    it('returns socket count from adapter rooms when namespace server is set', async () => {
      const mockRooms = new Map<string, Set<string>>();
      mockRooms.set('inst-1', new Set(['sock-a', 'sock-b']));
      const mockServer = {
        adapter: {
          rooms: mockRooms,
        },
      } as any;

      service.setServer(mockServer);

      await expect(service.getActiveRoomSocketCount('inst-1')).resolves.toBe(2);
      await expect(service.getActiveRoomSocketCount('inst-empty')).resolves.toBe(0);
    });

    it('passes real-time activeCount to mapper in listInstancesForController', async () => {
      const mockRooms = new Map<string, Set<string>>();
      mockRooms.set('inst-active', new Set(['s1']));
      service.setServer({
        adapter: { rooms: mockRooms },
      } as any);

      (mockInstanceService as any).listInstances = jest.fn().mockResolvedValue({
        rows: [
          { instanceId: 'inst-active', playerCount: 10 },
          { instanceId: 'inst-empty', playerCount: 5 },
        ],
        limit: 10,
        hasNextPage: false,
        nextCursor: null,
      });

      mockMapper.toInstanceListItemResponse = jest.fn().mockImplementation((row, activeCount) => ({
        instanceId: row.instanceId,
        playerCount: activeCount,
      })) as any;

      const result = await service.listInstancesForController({ limit: 10 });

      expect(mockMapper.toInstanceListItemResponse).toHaveBeenCalledWith(
        expect.objectContaining({ instanceId: 'inst-active' }),
        1,
      );
      expect(mockMapper.toInstanceListItemResponse).toHaveBeenCalledWith(
        expect.objectContaining({ instanceId: 'inst-empty' }),
        0,
      );
      expect(result.items[0]?.playerCount).toBe(1);
      expect(result.items[1]?.playerCount).toBe(0);
    });
  });

  describe('getInstanceByIdForController auto-abandonment', () => {
    it('does NOT auto-abandon idle instances on GET read (delegated to scheduler)', async () => {
      const pastTtlDate = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValueOnce({
        instanceId: 'inst-idle',
        status: 'open',
        hostUserId: 'host-1',
        version: 1,
        updatedAt: pastTtlDate,
      });
      (mockInstanceService as any).getPlayerByUserAndInstance = jest.fn().mockResolvedValue({
        userId: 'host-1',
        status: 'joined',
      });
      (mockInstanceService as any).disconnectPlayersByInstance = jest
        .fn()
        .mockResolvedValue(undefined);
      (mockInstanceService as any).abandonInstanceByScheduler = jest.fn().mockResolvedValue({
        abandoned: true,
        status: 'closed',
      });
      (mockInstanceService as any).listInstancePlayers = jest.fn().mockResolvedValue({
        items: [],
      });
      mockMapper.toInstanceDetailResponse = jest.fn().mockReturnValue({
        instanceId: 'inst-idle',
        status: 'open',
        players: [],
      }) as any;

      service.setServer({
        adapter: { rooms: new Map() },
      } as any);

      const result = await service.getInstanceByIdForController('inst-idle');

      expect((mockInstanceService as any).disconnectPlayersByInstance).not.toHaveBeenCalled();
      expect((mockInstanceService as any).abandonInstanceByScheduler).not.toHaveBeenCalled();
      expect(result.status).toBe('open');
    });

    it('eliminates instance when host is disconnected in open lobby', async () => {
      (mockInstanceService.getInstanceById as jest.Mock)
        .mockResolvedValueOnce({
          instanceId: 'inst-host-dc',
          status: 'open',
          hostUserId: 'host-1',
          version: 1,
          updatedAt: new Date().toISOString(),
        })
        .mockResolvedValueOnce({
          instanceId: 'inst-host-dc',
          status: 'closed',
          hostUserId: 'host-1',
          version: 2,
          updatedAt: new Date().toISOString(),
        });
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue({
        status: 'disconnected',
      });
      (mockInstanceService as any).listInstancePlayers = jest.fn().mockResolvedValue({ items: [] });
      mockMapper.toInstanceDetailResponse = jest.fn().mockReturnValue({
        instanceId: 'inst-host-dc',
        status: 'closed',
        players: [],
      }) as any;

      const result = await service.getInstanceByIdForController('inst-host-dc');

      expect(mockInstanceService.eliminateInstance).toHaveBeenCalledWith('inst-host-dc', 'host-1');
      expect(result.status).toBe('closed');
    });
  });

  describe('handlePlayerLeftSocket', () => {
    it('eliminates instance when host leaves open lobby', async () => {
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-host-leave',
        userId: 'host-123',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        instanceId: 'inst-host-leave',
        hostUserId: 'host-123',
        status: 'open',
      });

      await service.handlePlayerLeftSocket({
        socketId: 'sock-1',
        instanceId: 'inst-host-leave',
      });

      expect(mockInstanceService.eliminateInstance).toHaveBeenCalledWith(
        'inst-host-leave',
        'host-123',
      );
      expect(mockInstanceService.leaveInstancePlayer).not.toHaveBeenCalled();
    });

    it('schedules elimination with grace period when isExplicitLeave is false and cancels on rejoin', async () => {
      jest.useFakeTimers();
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-grace',
        userId: 'host-123',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        instanceId: 'inst-grace',
        hostUserId: 'host-123',
        status: 'open',
      });

      await service.handlePlayerLeftSocket({
        socketId: 'sock-grace',
        instanceId: 'inst-grace',
        isExplicitLeave: false,
      });

      expect(mockInstanceService.eliminateInstance).not.toHaveBeenCalled();

      // Host rejoins within grace period
      service.handlePlayerJoinedSocket({
        socketId: 'sock-new',
        instanceId: 'inst-grace',
        user: { sub: 'host-123' } as any,
      });

      jest.advanceTimersByTime(6000);

      expect(mockInstanceService.eliminateInstance).not.toHaveBeenCalled();
      jest.useRealTimers();
    });

    it('eliminates instance when grace period timer expires', async () => {
      jest.useFakeTimers();
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-expire',
        userId: 'host-123',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        instanceId: 'inst-expire',
        hostUserId: 'host-123',
        status: 'open',
      });

      await service.handlePlayerLeftSocket({
        socketId: 'sock-expire',
        instanceId: 'inst-expire',
        isExplicitLeave: false,
      });

      expect(mockInstanceService.eliminateInstance).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(20000);

      expect(mockInstanceService.eliminateInstance).toHaveBeenCalledWith('inst-expire', 'host-123');
      jest.useRealTimers();
    });

    it('disconnects regular player when non-host leaves', async () => {
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-guest-leave',
        userId: 'guest-456',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        instanceId: 'inst-guest-leave',
        hostUserId: 'host-123',
        status: 'open',
      });

      await service.handlePlayerLeftSocket({
        socketId: 'sock-2',
        instanceId: 'inst-guest-leave',
      });

      expect(mockInstanceService.eliminateInstance).not.toHaveBeenCalled();
      expect(mockInstanceService.leaveInstancePlayer).toHaveBeenCalledWith({
        instanceId: 'inst-guest-leave',
        userId: 'guest-456',
      });
    });

    it('preserves finished player status on disconnect and ignores non-explicit reload disconnects while running', async () => {
      (mockSocketRegistry.consume as jest.Mock).mockResolvedValue({
        instanceId: 'inst-running',
        userId: 'guest-456',
      });
      (mockInstanceService.getInstanceById as jest.Mock).mockResolvedValue({
        instanceId: 'inst-running',
        hostUserId: 'host-123',
        status: 'running',
      });
      (mockInstanceService.getPlayerByUserAndInstance as jest.Mock).mockResolvedValue({
        instancePlayerId: 'ip-1',
        status: 'finished',
      });

      await service.handlePlayerLeftSocket({
        socketId: 'sock-reload',
        instanceId: 'inst-running',
        isExplicitLeave: false,
      });

      expect(mockInstanceService.leaveInstancePlayer).not.toHaveBeenCalled();
      expect(mockInstanceService.eliminateInstance).not.toHaveBeenCalled();
    });
  });

  describe('authoritative battle completion & host end game', () => {
    it('lazily finishes a running instance on timeout during getInstanceByIdForController', async () => {
      const expiredRow = {
        instanceId: 'inst-expired',
        hostUserId: 'host-1',
        status: 'running',
        startedAt: new Date(Date.now() - 120_000).toISOString(),
        durationMs: 60_000,
        updatedAt: new Date().toISOString(),
        version: 1,
      };
      const finishedRow = { ...expiredRow, status: 'finished', closedAt: new Date().toISOString() };

      mockInstanceService.getInstanceById = jest
        .fn()
        .mockResolvedValueOnce(expiredRow)
        .mockResolvedValueOnce(finishedRow);
      mockInstanceService.listInstancePlayers = jest.fn().mockResolvedValue({
        items: [{ userId: 'host-1', status: 'playing' }],
      });
      mockInstanceService.finishInstance = jest
        .fn()
        .mockResolvedValue({ finished: true, closedAt: finishedRow.closedAt });
      mockMapper.toInstanceDetailResponse = jest.fn((row) => row as never);
      mockMapper.toInstancePlayerResponse = jest.fn((p) => p as never);

      const res = await service.getInstanceByIdForController('inst-expired');

      expect(mockInstanceService.finishInstance).toHaveBeenCalledWith('inst-expired', 'timeout');
      expect((res as unknown as { status: string }).status).toBe('finished');
    });

    it('lazily finishes a running instance when all non-disconnected players are finished', async () => {
      const runningRow = {
        instanceId: 'inst-all-done',
        hostUserId: 'host-1',
        status: 'running',
        startedAt: new Date().toISOString(),
        durationMs: 600_000,
        updatedAt: new Date().toISOString(),
        version: 1,
      };
      const finishedRow = { ...runningRow, status: 'finished', closedAt: new Date().toISOString() };

      mockInstanceService.getInstanceById = jest
        .fn()
        .mockResolvedValueOnce(runningRow)
        .mockResolvedValueOnce(finishedRow);
      mockInstanceService.listInstancePlayers = jest.fn().mockResolvedValue({
        items: [
          { userId: 'host-1', status: 'finished' },
          { userId: 'guest-2', status: 'finished' },
          { userId: 'guest-3', status: 'disconnected' },
        ],
      });
      mockInstanceService.finishInstance = jest
        .fn()
        .mockResolvedValue({ finished: true, closedAt: finishedRow.closedAt });
      mockMapper.toInstanceDetailResponse = jest.fn((row) => row as never);
      mockMapper.toInstancePlayerResponse = jest.fn((p) => p as never);

      const res = await service.getInstanceByIdForController('inst-all-done');

      expect(mockInstanceService.finishInstance).toHaveBeenCalledWith(
        'inst-all-done',
        'all_players_finished',
      );
      expect((res as unknown as { status: string }).status).toBe('finished');
    });

    it('ends the battle as host_ended when host invokes handleEndGameSocket', async () => {
      mockInstanceService.isHost = jest.fn().mockResolvedValue(true);
      mockInstanceService.finishInstance = jest
        .fn()
        .mockResolvedValue({ finished: true, closedAt: new Date().toISOString() });

      const ended = await service.handleEndGameSocket('inst-host-end', { sub: 'host-1' } as never);

      expect(ended).toBe(true);
      expect(mockInstanceService.finishInstance).toHaveBeenCalledWith(
        'inst-host-end',
        'host_ended',
      );
    });

    it('rejects handleEndGameSocket when called by a non-host', async () => {
      mockInstanceService.isHost = jest.fn().mockResolvedValue(false);
      mockInstanceService.finishInstance = jest.fn();

      const ended = await service.handleEndGameSocket('inst-host-end', { sub: 'guest-2' } as never);

      expect(ended).toBe(false);
      expect(mockInstanceService.finishInstance).not.toHaveBeenCalled();
    });

    it('marks player finished and reports allFinished via handlePlayerFinishedSocket', async () => {
      mockInstanceService.markPlayerFinished = jest
        .fn()
        .mockResolvedValue({ marked: true, allFinished: true });

      const result = await service.handlePlayerFinishedSocket(
        'inst-1',
        { sub: 'guest-2' } as never,
        'att-99',
      );

      expect(mockInstanceService.markPlayerFinished).toHaveBeenCalledWith(
        'inst-1',
        'guest-2',
        'att-99',
      );
      expect(result).toEqual({ marked: true, allFinished: true });
    });

    it('lazily completes a due countdown during getInstanceByIdForController', async () => {
      const countdownRow = {
        instanceId: 'inst-countdown-due',
        hostUserId: 'host-1',
        status: 'countdown',
        countdownStartedAt: new Date(Date.now() - 10_000).toISOString(),
        startedAt: null,
        durationMs: 60_000,
        updatedAt: new Date().toISOString(),
        version: 2,
      };
      const runningRow = {
        ...countdownRow,
        status: 'running',
        startedAt: new Date().toISOString(),
        countdownStartedAt: null,
        version: 3,
      };

      mockInstanceService.getInstanceById = jest
        .fn()
        .mockResolvedValueOnce(countdownRow)
        .mockResolvedValueOnce(runningRow);
      mockInstanceService.getPlayerByUserAndInstance = jest
        .fn()
        .mockResolvedValue({ userId: 'host-1', status: 'joined' });
      mockInstanceService.completeCountdownByScheduler = jest
        .fn()
        .mockResolvedValue({ completed: true, status: 'running', startedAt: runningRow.startedAt });
      mockInstanceService.listInstancePlayers = jest.fn().mockResolvedValue({
        items: [{ userId: 'host-1', status: 'joined' }],
      });
      mockMapper.toInstanceDetailResponse = jest.fn((row) => row as never);
      mockMapper.toInstancePlayerResponse = jest.fn((p) => p as never);

      const res = await service.getInstanceByIdForController('inst-countdown-due');

      expect(mockInstanceService.completeCountdownByScheduler).toHaveBeenCalledWith({
        instanceId: 'inst-countdown-due',
        expectedVersion: 2,
      });
      expect((res as unknown as { status: string }).status).toBe('running');
    });

    it('disconnects non-host player via leaveInstanceForController', async () => {
      mockInstanceService.getInstanceById = jest.fn().mockResolvedValue({
        instanceId: 'inst-open',
        hostUserId: 'host-1',
        status: 'open',
      });
      mockInstanceService.getPlayerByUserAndInstance = jest
        .fn()
        .mockResolvedValue({ userId: 'guest-2', status: 'joined' });
      mockInstanceService.leaveInstancePlayer = jest.fn().mockResolvedValue(undefined);

      const res = await service.leaveInstanceForController('inst-open', {
        sub: 'guest-2',
      } as never);

      expect(res.message).toBe('Left instance successfully');
      expect(mockInstanceService.leaveInstancePlayer).toHaveBeenCalledWith({
        instanceId: 'inst-open',
        userId: 'guest-2',
      });
      expect(mockEventBus.emitPlayerDisconnected).toHaveBeenCalled();
    });
  });

  describe('VIP live room capacity limits', () => {
    const makeVipService = (tier: 'free' | 'vip') => {
      mockInstanceService.createInstance = jest
        .fn()
        .mockResolvedValue({ instanceId: 'inst-new', hostUserId: 'host-1' });
      const entitlementService = {
        getUserEntitlement: jest.fn().mockResolvedValue({
          tier,
          isVip: tier === 'vip',
          vipExpiresAt: tier === 'vip' ? '2026-07-01T00:00:00.000Z' : null,
          daysRemaining: tier === 'vip' ? 30 : 0,
          limits: PLAN_LIMITS[tier],
        }),
      } as unknown as EntitlementService;

      return new InstanceApplicationService(
        mockInstanceService as InstanceService,
        mockMapper as InstanceResponseMapper,
        mockEventBus as InstanceDomainEventBusPort,
        mockSocketRegistry as SocketConnectionRegistryPort,
        mockLogger as unknown as PinoLogger,
        mockAttemptAppService as AttemptApplicationService,
        entitlementService,
      );
    };

    it('defaults omitted maxPlayers to 30 for free hosts and rejects capacities above 30', async () => {
      const freeAppService = makeVipService('free');
      const user = { sub: 'host-1', role: 'user' as const };

      await freeAppService.createInstance({ quizId: 'quiz-1', user, maxPlayers: null });
      expect(mockInstanceService.createInstance).toHaveBeenCalledWith({
        quizId: 'quiz-1',
        user,
        maxPlayers: 30,
      });

      await expect(
        freeAppService.createInstance({ quizId: 'quiz-1', user, maxPlayers: 31 }),
      ).rejects.toThrow(VipRequiredLargeRoomError);
    });

    it('defaults omitted maxPlayers to 100 for VIP hosts and allows up to 100 players', async () => {
      const vipAppService = makeVipService('vip');
      const user = { sub: 'host-1', role: 'user' as const };

      await vipAppService.createInstance({ quizId: 'quiz-1', user, maxPlayers: null });
      expect(mockInstanceService.createInstance).toHaveBeenCalledWith({
        quizId: 'quiz-1',
        user,
        maxPlayers: 100,
      });

      await vipAppService.createInstance({ quizId: 'quiz-1', user, maxPlayers: 100 });
      expect(mockInstanceService.createInstance).toHaveBeenLastCalledWith({
        quizId: 'quiz-1',
        user,
        maxPlayers: 100,
      });
    });
  });
});
