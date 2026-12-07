import type { PinoLogger } from 'nestjs-pino';
import type { Server, Socket } from 'socket.io';
import type { WsJwtGuard } from '@/common/guards/ws-jwt.guard';
import { CoinGateway } from './coin.gateway';

interface FakeSocket {
  id: string;
  data: Record<string, unknown>;
  user?: { sub?: string };
  handshake: {
    auth?: { token?: string };
    headers: Record<string, string | string[] | undefined>;
    address?: string;
  };
  rooms: Set<string>;
  join: jest.Mock;
  leave: jest.Mock;
  disconnect: jest.Mock;
  emit: jest.Mock;
}

const makeSocket = (overrides: Partial<FakeSocket> = {}): FakeSocket => ({
  id: overrides.id ?? 'sock-1',
  data: overrides.data ?? {},
  user: overrides.user,
  handshake: overrides.handshake ?? {
    auth: {},
    headers: {},
    address: '127.0.0.1',
  },
  rooms: overrides.rooms ?? new Set(),
  join: jest.fn().mockResolvedValue(undefined),
  leave: jest.fn().mockResolvedValue(undefined),
  disconnect: jest.fn(),
  emit: jest.fn(),
});

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  }) as unknown as PinoLogger;

const makeWsJwtGuard = (resolvedUser?: { sub?: string } | null): WsJwtGuard =>
  ({
    attachAuthMiddleware: jest.fn(),
    resolveConnectionUser: jest.fn(async (client: FakeSocket) => {
      if (client.user?.sub) return client.user;
      if (resolvedUser?.sub) {
        client.user = resolvedUser;
        return resolvedUser;
      }
      return null;
    }),
  }) as unknown as WsJwtGuard;

describe('CoinGateway.handleConnection', () => {
  it('disconnects immediately when there is no authenticated user', async () => {
    const logger = makeLogger();
    const gateway = new CoinGateway(makeWsJwtGuard(null), logger);
    const socket = makeSocket({ data: {} });

    await gateway.handleConnection(socket as unknown as Socket);

    expect(socket.disconnect).toHaveBeenCalledWith(true);
  });

  it('keeps the connection open when the user is authenticated', async () => {
    const logger = makeLogger();
    const gateway = new CoinGateway(makeWsJwtGuard(null), logger);
    const socket = makeSocket({
      user: { sub: 'user-42' },
      handshake: { auth: { token: 'x' }, headers: {}, address: '127.0.0.1' },
    });

    await gateway.handleConnection(socket as unknown as Socket);

    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.join).toHaveBeenCalledWith('user:user-42');
  });

  it('registers handshake middleware on afterInit', () => {
    const logger = makeLogger();
    const guard = makeWsJwtGuard(null);
    const gateway = new CoinGateway(guard, logger);
    const server = { use: jest.fn() } as unknown as Server;
    gateway.server = server;

    gateway.afterInit();
    expect(guard.attachAuthMiddleware).toHaveBeenCalledWith(server);
  });

  it('handlePing returns local count without cross-node fetchSockets', async () => {
    const logger = makeLogger();
    const gateway = new CoinGateway(makeWsJwtGuard(null), logger);

    const socketA = makeSocket({
      id: 'sock-a',
      user: { sub: 'user-42' },
    });
    const socketB = makeSocket({
      id: 'sock-b',
      user: { sub: 'user-42' },
    });

    await gateway.handleConnection(socketA as unknown as Socket);
    await gateway.handleConnection(socketB as unknown as Socket);

    const result = await gateway.handlePing({ sub: 'user-42' } as never);

    expect(result).toEqual({ ok: true, connectedCount: 2, localCount: 2 });
    expect(gateway.server).toBeUndefined();
  });

  it('pushToUser includes createdAt on coin:transaction_recorded payloads', () => {
    const logger = makeLogger();
    const gateway = new CoinGateway(makeWsJwtGuard(null), logger);
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    gateway.server = { to } as unknown as Server;

    const ts = new Date('2026-12-06T00:00:00.000Z');
    gateway.pushToUser({
      eventType: 'coin.transaction_recorded',
      transactionId: 'tx-1',
      userId: 'user-42',
      reason: 'QUIZ_COMPLETION_REWARD',
      amount: 5,
      balanceAfter: 105,
      referenceType: 'attempt',
      referenceId: 'att-1',
      timestamp: ts,
    });

    expect(to).toHaveBeenCalledWith('user:user-42');
    expect(emit).toHaveBeenCalledWith(
      'coin:transaction_recorded',
      expect.objectContaining({
        createdAt: ts.toISOString(),
        timestamp: ts.toISOString(),
      }),
    );
  });
});
