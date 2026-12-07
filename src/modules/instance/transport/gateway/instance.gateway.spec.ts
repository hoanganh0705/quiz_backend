import { InstanceFullError, PlayerAlreadyJoinedError } from '../../domain/errors';

import { InstanceGateway } from './instance.gateway';

import type { Socket } from 'socket.io';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { InstanceApplicationService } from '../../application/instance.application.service';

const user: JwtPayload = { sub: 'user-1', role: 'user' };

function makeSocket(id = 'sock-1'): Socket {
  return {
    id,
    data: {},
    rooms: new Set([id]),
    join: jest.fn().mockResolvedValue(undefined),
    leave: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn(),
  } as unknown as Socket;
}

function makeGateway(appOverrides: Partial<InstanceApplicationService> = {}) {
  const appService = {
    setServer: jest.fn(),
    joinInstance: jest.fn().mockResolvedValue({ message: 'ok' }),
    isExistingInstanceMember: jest.fn().mockResolvedValue(false),
    handleJoinInstanceSocket: jest.fn().mockResolvedValue({ status: 'open', quizTitle: 'Quiz' }),
    handleStartGameSocket: jest.fn().mockResolvedValue(false),
    handlePlayerJoinedSocket: jest.fn(),
    handlePlayerLeftSocket: jest.fn().mockResolvedValue(undefined),
    restorePlayerOnReconnect: jest.fn().mockResolvedValue(undefined),
    ...appOverrides,
  } as unknown as InstanceApplicationService;

  const wsJwtGuard = {
    attachAuthMiddleware: jest.fn(),
    resolveConnectionUser: jest.fn().mockResolvedValue(user),
  } as never;

  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as never;

  const gateway = new InstanceGateway(appService, wsJwtGuard, logger);
  const emit = jest.fn();
  const to = jest.fn().mockReturnValue({ emit });
  gateway.server = { to } as never;

  return { gateway, appService, to, emit };
}

describe('InstanceGateway', () => {
  it('rejects handleJoinInstance before joining room when joinInstance fails for non-member', async () => {
    const { gateway, appService } = makeGateway({
      joinInstance: jest.fn().mockRejectedValue(new InstanceFullError()),
      isExistingInstanceMember: jest.fn().mockResolvedValue(false),
    });
    const client = makeSocket();

    await expect(
      gateway.handleJoinInstance(client, { instanceId: 'inst-1' }, user),
    ).rejects.toThrow(InstanceFullError);

    expect(client.join).not.toHaveBeenCalled();
    expect(appService.handlePlayerJoinedSocket).not.toHaveBeenCalled();
  });

  it('joins room and passes isHost when joinInstance succeeds', async () => {
    const { gateway, appService } = makeGateway({
      handleStartGameSocket: jest.fn().mockResolvedValue(true),
    });
    const client = makeSocket();

    const response = await gateway.handleJoinInstance(client, { instanceId: 'inst-1' }, user);

    expect(response.event).toBe('joined');
    expect(client.join).toHaveBeenCalledWith('inst-1');
    expect(appService.handlePlayerJoinedSocket).toHaveBeenCalledWith({
      socketId: 'sock-1',
      instanceId: 'inst-1',
      user,
      isHost: true,
    });
  });

  it('allows reconnect when PlayerAlreadyJoinedError is thrown', async () => {
    const { gateway } = makeGateway({
      joinInstance: jest.fn().mockRejectedValue(new PlayerAlreadyJoinedError()),
    });
    const client = makeSocket();

    const response = await gateway.handleJoinInstance(client, { instanceId: 'inst-1' }, user);
    expect(response.event).toBe('joined');
    expect(client.join).toHaveBeenCalledWith('inst-1');
  });

  it('emits question_revealed without a broadcast ack callback', async () => {
    const { gateway, to, emit } = makeGateway({
      handleStartGameSocket: jest.fn().mockResolvedValue(true),
    });
    const client = makeSocket();

    const res = await gateway.handleQuestionRevealed(
      client,
      { instanceId: 'inst-1', questionNumber: 1, totalQuestions: 5 },
      user,
    );

    expect(res).toEqual({ event: 'ack', data: { received: true } });
    expect(to).toHaveBeenCalledWith('inst-1');
    expect(emit).toHaveBeenCalledWith(
      'question_revealed',
      expect.objectContaining({ questionNumber: 1, totalQuestions: 5 }),
    );
    expect(emit.mock.calls[0]).toHaveLength(2);
  });
});
