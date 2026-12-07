import { beforeEach, describe, expect, it, jest } from '@jest/globals';

import { CHAT_WS_EVENTS } from '../../domain/types';
import { ChatGateway } from './chat.gateway';

import type { PinoLogger } from 'nestjs-pino';
import type { Server, Socket } from 'socket.io';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { WsJwtGuard } from '@/common/guards/ws-jwt.guard';
import type {
  BlockRepositoryPort,
  FriendshipRepositoryPort,
} from '@/modules/social/domain/ports';
import type { ChatRepositoryPort } from '../../domain/ports';

const USER_A = '00000000-0000-7000-8000-000000000001';
const USER_B = '00000000-0000-7000-8000-000000000002';
const USER_C = '00000000-0000-7000-8000-000000000003';
const CONV_ID = '00000000-0000-7000-8000-000000000010';

interface FakeSocket {
  id: string;
  user?: { sub?: string };
  join: jest.Mock;
  leave: jest.Mock;
  disconnect: jest.Mock;
}

const makeSocket = (id: string, userId?: string): FakeSocket => ({
  id,
  user: userId ? { sub: userId } : undefined,
  join: jest.fn(),
  leave: jest.fn(),
  disconnect: jest.fn(),
});

describe('ChatGateway', () => {
  let wsJwtGuard: jest.Mocked<Pick<WsJwtGuard, 'attachAuthMiddleware' | 'resolveConnectionUser'>>;
  let chatRepo: jest.Mocked<Pick<ChatRepositoryPort, 'findConversationById'>>;
  let friendshipRepo: jest.Mocked<
    Pick<FriendshipRepositoryPort, 'getFriends' | 'findAcceptedFriendship'>
  >;
  let blockRepo: jest.Mocked<Pick<BlockRepositoryPort, 'isBlocked'>>;
  let logger: PinoLogger;
  let roomEmit: jest.Mock;
  let serverTo: jest.Mock;
  let gateway: ChatGateway;

  beforeEach(() => {
    wsJwtGuard = {
      attachAuthMiddleware: jest.fn(),
      resolveConnectionUser: jest.fn(async (client: Socket) => {
        const fake = client as unknown as FakeSocket;
        return fake.user?.sub ? (fake.user as JwtPayload) : null;
      }),
    };
    chatRepo = {
      findConversationById: jest.fn(),
    };
    friendshipRepo = {
      getFriends: jest.fn(async () => []),
      findAcceptedFriendship: jest.fn(async () => ({ friendshipId: 'f-1' }) as never),
    };
    blockRepo = {
      isBlocked: jest.fn(async () => false),
    };
    logger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    } as unknown as PinoLogger;

    roomEmit = jest.fn();
    serverTo = jest.fn(() => ({ emit: roomEmit }));

    gateway = new ChatGateway(
      wsJwtGuard as unknown as WsJwtGuard,
      chatRepo as unknown as ChatRepositoryPort,
      friendshipRepo as unknown as FriendshipRepositoryPort,
      blockRepo as unknown as BlockRepositoryPort,
      logger,
    );
    gateway.server = { to: serverTo } as unknown as Server;
  });

  describe('connection & multi-tab presence', () => {
    it('disconnects unauthenticated sockets immediately', async () => {
      const sock = makeSocket('sock-unauth');

      await gateway.handleConnection(sock as unknown as Socket);

      expect(sock.disconnect).toHaveBeenCalledWith(true);
      expect(sock.join).not.toHaveBeenCalled();
    });

    it('joins user room and broadcasts online/offline presence only on 0->1 and 1->0 transitions', async () => {
      friendshipRepo.getFriends.mockResolvedValue([
        {
          friendshipId: 'f1',
          userId: USER_B,
          username: 'friend_b',
          avatarUrl: null,
          friendsSince: new Date(),
        },
      ]);

      // Connect USER_B first so USER_B is online to receive USER_A's presence
      const sockB = makeSocket('sock-b1', USER_B);
      await gateway.handleConnection(sockB as unknown as Socket);
      serverTo.mockClear();
      roomEmit.mockClear();

      // USER_A opens tab 1 (0 -> 1: broadcasts online: true to USER_B)
      const sockA1 = makeSocket('sock-a1', USER_A);
      await gateway.handleConnection(sockA1 as unknown as Socket);

      expect(sockA1.join).toHaveBeenCalledWith(`user:${USER_A}`);
      expect(gateway.isUserOnline(USER_A)).toBe(true);
      expect(serverTo).toHaveBeenCalledWith(`user:${USER_B}`);
      expect(roomEmit).toHaveBeenCalledWith(CHAT_WS_EVENTS.PRESENCE, {
        userId: USER_A,
        online: true,
      });

      serverTo.mockClear();
      roomEmit.mockClear();

      // USER_A opens tab 2 (1 -> 2: no duplicate broadcast)
      const sockA2 = makeSocket('sock-a2', USER_A);
      await gateway.handleConnection(sockA2 as unknown as Socket);
      expect(roomEmit).not.toHaveBeenCalled();

      // USER_A closes tab 1 (2 -> 1: still online, no offline broadcast)
      await gateway.handleDisconnect(sockA1 as unknown as Socket);
      expect(gateway.isUserOnline(USER_A)).toBe(true);
      expect(roomEmit).not.toHaveBeenCalled();

      // USER_A closes tab 2 (1 -> 0: broadcasts online: false to USER_B)
      await gateway.handleDisconnect(sockA2 as unknown as Socket);
      expect(gateway.isUserOnline(USER_A)).toBe(false);
      expect(serverTo).toHaveBeenCalledWith(`user:${USER_B}`);
      expect(roomEmit).toHaveBeenCalledWith(CHAT_WS_EVENTS.PRESENCE, {
        userId: USER_A,
        online: false,
      });
    });

    it('returns online friend IDs on chat:presence_sync', async () => {
      friendshipRepo.getFriends.mockResolvedValue([
        {
          friendshipId: 'f1',
          userId: USER_B,
          username: 'friend_b',
          avatarUrl: null,
          friendsSince: new Date(),
        },
        {
          friendshipId: 'f2',
          userId: USER_C,
          username: 'friend_c',
          avatarUrl: null,
          friendsSince: new Date(),
        },
      ]);

      await gateway.handleConnection(makeSocket('sock-b1', USER_B) as unknown as Socket);

      const res = await gateway.handlePresenceSync({ sub: USER_A } as JwtPayload);
      expect(res).toEqual({ onlineUserIds: [USER_B] });
    });
  });

  describe('realtime emissions', () => {
    it('emits chat:message to each unique recipient room', () => {
      const payload = {
        conversationId: CONV_ID,
        message: {
          messageId: 'm1',
          conversationId: CONV_ID,
          senderId: USER_A,
          clientMessageId: null,
          content: 'yo',
          deletedAt: null,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      };

      gateway.emitMessage([USER_B, USER_A, USER_B], payload);

      expect(serverTo).toHaveBeenCalledTimes(2);
      expect(serverTo).toHaveBeenCalledWith(`user:${USER_B}`);
      expect(serverTo).toHaveBeenCalledWith(`user:${USER_A}`);
      expect(roomEmit).toHaveBeenCalledWith(CHAT_WS_EVENTS.MESSAGE, payload);
    });
  });

  describe('handleTyping', () => {
    it('relays typing event to peer room when caller is a participant and not blocked', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce({
        conversationId: CONV_ID,
        participantAId: USER_A,
        participantBId: USER_B,
        lastMessageId: null,
        lastMessagePreview: null,
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      });

      const res = await gateway.handleTyping(
        makeSocket('sock-a1', USER_A) as unknown as Socket,
        { sub: USER_A } as JwtPayload,
        { conversationId: CONV_ID, isTyping: true },
      );

      expect(res).toEqual({ ok: true });
      expect(serverTo).toHaveBeenCalledWith(`user:${USER_B}`);
      expect(roomEmit).toHaveBeenCalledWith(CHAT_WS_EVENTS.TYPING, {
        conversationId: CONV_ID,
        userId: USER_A,
        isTyping: true,
      });
    });

    it('rejects typing relay for non-participants', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce({
        conversationId: CONV_ID,
        participantAId: USER_A,
        participantBId: USER_B,
        lastMessageId: null,
        lastMessagePreview: null,
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      });

      const res = await gateway.handleTyping(
        makeSocket('sock-c1', USER_C) as unknown as Socket,
        { sub: USER_C } as JwtPayload,
        { conversationId: CONV_ID, isTyping: true },
      );

      expect(res).toEqual({ ok: false });
      expect(roomEmit).not.toHaveBeenCalled();
    });

    it('rejects typing relay when blocked', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce({
        conversationId: CONV_ID,
        participantAId: USER_A,
        participantBId: USER_B,
        lastMessageId: null,
        lastMessagePreview: null,
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      });
      blockRepo.isBlocked.mockResolvedValueOnce(true);

      const res = await gateway.handleTyping(
        makeSocket('sock-a1', USER_A) as unknown as Socket,
        { sub: USER_A } as JwtPayload,
        { conversationId: CONV_ID, isTyping: true },
      );

      expect(res).toEqual({ ok: false });
      expect(roomEmit).not.toHaveBeenCalled();
    });
  });
});
