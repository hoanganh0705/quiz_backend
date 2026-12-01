import { describe, expect, it, jest, beforeEach } from '@jest/globals';

import {
  ChatBlockedError,
  ChatConversationNotFoundError,
  ChatInvalidContentError,
  ChatMessageForbiddenError,
  ChatMessageNotFoundError,
  ChatNotFriendsError,
} from '../errors';
import { CHAT_MESSAGE_MAX_LENGTH } from '../types';
import { ChatService } from './chat.service';

import type {
  BlockRepositoryPort,
  FriendshipRepositoryPort,
} from '@/modules/social/domain/ports';
import type { ChatRepositoryPort, ConversationRecord, ConversationWithPeerRow } from '../ports';
import type { DirectMessageItem } from '../types';

const USER_A = '00000000-0000-7000-8000-000000000001';
const USER_B = '00000000-0000-7000-8000-000000000002';
const USER_C = '00000000-0000-7000-8000-000000000003';
const CONV_ID = '00000000-0000-7000-8000-000000000010';
const MSG_ID = '00000000-0000-7000-8000-000000000020';

function makeConv(overrides: Partial<ConversationRecord> = {}): ConversationRecord {
  return {
    conversationId: CONV_ID,
    participantAId: USER_A,
    participantBId: USER_B,
    lastMessageId: null,
    lastMessagePreview: null,
    lastMessageAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeConvWithPeer(
  overrides: Partial<ConversationWithPeerRow> = {},
): ConversationWithPeerRow {
  return {
    ...makeConv(),
    unreadCount: 0,
    peerLastReadAt: null,
    peer: {
      userId: USER_B,
      username: 'friend_b',
      displayName: 'Friend B',
      avatarUrl: null,
    },
    ...overrides,
  };
}

function makeMessage(overrides: Partial<DirectMessageItem> = {}): DirectMessageItem {
  return {
    messageId: MSG_ID,
    conversationId: CONV_ID,
    senderId: USER_A,
    clientMessageId: null,
    content: 'Hello friend',
    deletedAt: null,
    createdAt: '2026-12-01T10:05:00.000Z',
    ...overrides,
  };
}

describe('ChatService', () => {
  let chatRepo: jest.Mocked<ChatRepositoryPort>;
  let friendshipRepo: jest.Mocked<Pick<FriendshipRepositoryPort, 'findAcceptedFriendship'>>;
  let blockRepo: jest.Mocked<Pick<BlockRepositoryPort, 'isBlocked' | 'getBlockedUsers'>>;
  let service: ChatService;

  beforeEach(() => {
    chatRepo = {
      findOrCreateConversation: jest.fn(),
      findConversationById: jest.fn(),
      findConversationWithPeerForUser: jest.fn(),
      listConversationsForUser: jest.fn(),
      listMessages: jest.fn(),
      createMessage: jest.fn(),
      markConversationRead: jest.fn(),
      findMessageById: jest.fn(),
      softDeleteMessage: jest.fn(),
      getTotalUnreadCount: jest.fn(),
    };
    friendshipRepo = {
      findAcceptedFriendship: jest.fn(),
    };
    blockRepo = {
      isBlocked: jest.fn(),
      getBlockedUsers: jest.fn(),
    };

    blockRepo.isBlocked.mockResolvedValue(false);
    blockRepo.getBlockedUsers.mockResolvedValue([]);
    friendshipRepo.findAcceptedFriendship.mockResolvedValue({
      friendshipId: 'f1',
      requesterId: USER_A,
      addresseeId: USER_B,
      status: 'accepted',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    service = new ChatService(
      chatRepo,
      friendshipRepo as unknown as FriendshipRepositoryPort,
      blockRepo as unknown as BlockRepositoryPort,
    );
  });

  describe('startConversation', () => {
    it('rejects starting a conversation with self', async () => {
      await expect(service.startConversation(USER_A, USER_A)).rejects.toThrow(ChatNotFriendsError);
    });

    it('rejects when either user has blocked the other', async () => {
      blockRepo.isBlocked.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

      await expect(service.startConversation(USER_A, USER_B)).rejects.toThrow(ChatBlockedError);
    });

    it('rejects when users are not accepted friends', async () => {
      friendshipRepo.findAcceptedFriendship.mockResolvedValueOnce(null);

      await expect(service.startConversation(USER_A, USER_B)).rejects.toThrow(ChatNotFriendsError);
    });

    it('sorts participant IDs canonically and returns the conversation summary', async () => {
      chatRepo.findOrCreateConversation.mockResolvedValueOnce(makeConv());
      chatRepo.findConversationWithPeerForUser.mockResolvedValueOnce(makeConvWithPeer());

      const result = await service.startConversation(USER_B, USER_A);

      expect(chatRepo.findOrCreateConversation).toHaveBeenCalledWith(USER_A, USER_B);
      expect(result.conversationId).toBe(CONV_ID);
      expect(result.canSend).toBe(true);
      expect(result.readOnlyReason).toBeNull();
    });
  });

  describe('listConversations', () => {
    it('marks unfriended conversations as read-only and hides blocked peers', async () => {
      chatRepo.listConversationsForUser.mockResolvedValueOnce([
        makeConvWithPeer({ conversationId: CONV_ID }),
        makeConvWithPeer({
          conversationId: '00000000-0000-7000-8000-000000000011',
          peer: { userId: USER_C, username: 'blocked_c', displayName: null, avatarUrl: null },
        }),
      ]);
      friendshipRepo.findAcceptedFriendship
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      blockRepo.isBlocked
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);

      const page = await service.listConversations(USER_A);

      expect(page.items).toHaveLength(1);
      expect(page.items[0]?.canSend).toBe(false);
      expect(page.items[0]?.readOnlyReason).toBe('not_friends');
    });
  });

  describe('sendMessage', () => {
    it('rejects empty or oversized content', async () => {
      await expect(
        service.sendMessage(USER_A, CONV_ID, { content: '   ' }),
      ).rejects.toThrow(ChatInvalidContentError);

      await expect(
        service.sendMessage(USER_A, CONV_ID, { content: 'a'.repeat(CHAT_MESSAGE_MAX_LENGTH + 1) }),
      ).rejects.toThrow(ChatInvalidContentError);
    });

    it('rejects non-participants', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());

      await expect(
        service.sendMessage(USER_C, CONV_ID, { content: 'hi' }),
      ).rejects.toThrow(ChatConversationNotFoundError);
    });

    it('rejects sending when unfriended', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());
      friendshipRepo.findAcceptedFriendship.mockResolvedValueOnce(null);

      await expect(
        service.sendMessage(USER_A, CONV_ID, { content: 'hi' }),
      ).rejects.toThrow(ChatNotFriendsError);
    });

    it('trims content, passes clientMessageId, and returns created flag', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());
      chatRepo.createMessage.mockResolvedValueOnce({
        message: makeMessage({ clientMessageId: '11111111-1111-4111-8111-111111111111' }),
        created: true,
      });

      const res = await service.sendMessage(USER_A, CONV_ID, {
        content: '  Hello friend  ',
        clientMessageId: '11111111-1111-4111-8111-111111111111',
      });

      expect(chatRepo.createMessage).toHaveBeenCalledWith({
        conversationId: CONV_ID,
        senderId: USER_A,
        recipientId: USER_B,
        content: 'Hello friend',
        preview: 'Hello friend',
        clientMessageId: '11111111-1111-4111-8111-111111111111',
      });
      expect(res.created).toBe(true);
      expect(res.peerId).toBe(USER_B);
    });
  });

  describe('listMessages', () => {
    it('blanks content for soft-deleted messages', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());
      chatRepo.listMessages.mockResolvedValueOnce([
        makeMessage({ deletedAt: '2026-12-01T10:06:00.000Z', content: 'secret' }),
      ]);

      const page = await service.listMessages(USER_A, CONV_ID);

      expect(page.items[0]?.content).toBe('');
      expect(page.items[0]?.deletedAt).toBe('2026-12-01T10:06:00.000Z');
    });
  });

  describe('deleteMessage', () => {
    it('throws when message is not found', async () => {
      chatRepo.findMessageById.mockResolvedValueOnce(null);

      await expect(service.deleteMessage(USER_A, MSG_ID)).rejects.toThrow(
        ChatMessageNotFoundError,
      );
    });

    it('forbids deleting another user’s message', async () => {
      chatRepo.findMessageById.mockResolvedValueOnce(makeMessage({ senderId: USER_B }));
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());

      await expect(service.deleteMessage(USER_A, MSG_ID)).rejects.toThrow(
        ChatMessageForbiddenError,
      );
    });

    it('soft-deletes sender’s own message', async () => {
      chatRepo.findMessageById.mockResolvedValueOnce(makeMessage({ senderId: USER_A }));
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());
      chatRepo.softDeleteMessage.mockResolvedValueOnce(
        makeMessage({ deletedAt: '2026-12-01T10:07:00.000Z' }),
      );

      const result = await service.deleteMessage(USER_A, MSG_ID);

      expect(result.messageId).toBe(MSG_ID);
      expect(result.deletedAt).toBe('2026-12-01T10:07:00.000Z');
      expect(result.peerId).toBe(USER_B);
    });
  });

  describe('markConversationRead & getUnreadCount', () => {
    it('marks conversation read and returns peerId', async () => {
      chatRepo.findConversationById.mockResolvedValueOnce(makeConv());
      chatRepo.markConversationRead.mockResolvedValueOnce({
        readAt: '2026-12-01T10:10:00.000Z',
      });

      const result = await service.markConversationRead(USER_A, CONV_ID);
      expect(result.readerId).toBe(USER_A);
      expect(result.peerId).toBe(USER_B);
      expect(result.readAt).toBe('2026-12-01T10:10:00.000Z');
    });

    it('returns total unread count excluding blocked users', async () => {
      blockRepo.getBlockedUsers.mockResolvedValueOnce([
        { blockId: 'b1', blockedId: USER_C, username: 'c', avatarUrl: null, reason: null, blockedAt: new Date() },
      ]);
      chatRepo.getTotalUnreadCount.mockResolvedValueOnce(4);

      const res = await service.getUnreadCount(USER_A);
      expect(chatRepo.getTotalUnreadCount).toHaveBeenCalledWith(USER_A, [USER_C]);
      expect(res).toEqual({ totalUnread: 4 });
    });
  });
});
