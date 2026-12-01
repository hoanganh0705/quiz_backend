import { Inject, Injectable } from '@nestjs/common';

import {
  BLOCK_REPOSITORY_PORT,
  FRIENDSHIP_REPOSITORY_PORT,
} from '@/modules/social/domain/ports';

import {
  ChatBlockedError,
  ChatConversationNotFoundError,
  ChatInvalidContentError,
  ChatMessageForbiddenError,
  ChatMessageNotFoundError,
  ChatNotFriendsError,
} from '../errors';
import { CHAT_REPOSITORY_PORT } from '../ports';
import {
  CHAT_DEFAULT_PAGE_LIMIT,
  CHAT_MAX_PAGE_LIMIT,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_MESSAGE_MIN_LENGTH,
  CHAT_PREVIEW_MAX_LENGTH,
} from '../types';

import type { PaginatedResult } from '@/common/responses/paginated-result';
import type {
  BlockRepositoryPort,
  FriendshipRepositoryPort,
} from '@/modules/social/domain/ports';
import type { ChatRepositoryPort, ConversationRecord } from '../ports';
import type {
  ConversationCursorPayload,
  ConversationSummary,
  DirectMessageItem,
  MessageCursorPayload,
} from '../types';

function encodeCursor<T extends object>(payload: T): string {
  return Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
}

function decodeCursor<T>(raw?: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(raw, 'base64url').toString('utf-8')) as T;
  } catch {
    return null;
  }
}

function toCanonicalPair(userA: string, userB: string): [string, string] {
  return userA < userB ? [userA, userB] : [userB, userA];
}

function getPeerId(conversation: ConversationRecord, userId: string): string {
  return conversation.participantAId === userId
    ? conversation.participantBId
    : conversation.participantAId;
}

function buildPreview(content: string): string {
  const collapsed = content.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= CHAT_PREVIEW_MAX_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, CHAT_PREVIEW_MAX_LENGTH - 1)}…`;
}

function sanitizeMessage(message: DirectMessageItem): DirectMessageItem {
  if (message.deletedAt !== null) {
    return { ...message, content: '' };
  }
  return message;
}

@Injectable()
export class ChatService {
  constructor(
    @Inject(CHAT_REPOSITORY_PORT)
    private readonly chatRepository: ChatRepositoryPort,
    @Inject(FRIENDSHIP_REPOSITORY_PORT)
    private readonly friendshipRepository: FriendshipRepositoryPort,
    @Inject(BLOCK_REPOSITORY_PORT)
    private readonly blockRepository: BlockRepositoryPort,
  ) {}

  private async isEitherBlocked(userA: string, userB: string): Promise<boolean> {
    const [aBlockedB, bBlockedA] = await Promise.all([
      this.blockRepository.isBlocked(userA, userB),
      this.blockRepository.isBlocked(userB, userA),
    ]);
    return aBlockedB || bBlockedA;
  }

  private async assertParticipant(
    conversationId: string,
    userId: string,
  ): Promise<{ conversation: ConversationRecord; peerId: string }> {
    const conversation = await this.chatRepository.findConversationById(conversationId);
    if (
      !conversation ||
      (conversation.participantAId !== userId && conversation.participantBId !== userId)
    ) {
      throw new ChatConversationNotFoundError(conversationId);
    }
    return { conversation, peerId: getPeerId(conversation, userId) };
  }

  async startConversation(userId: string, friendId: string): Promise<ConversationSummary> {
    if (userId === friendId) {
      throw new ChatNotFriendsError();
    }

    if (await this.isEitherBlocked(userId, friendId)) {
      throw new ChatBlockedError();
    }

    const friendship = await this.friendshipRepository.findAcceptedFriendship(userId, friendId);
    if (!friendship) {
      throw new ChatNotFriendsError();
    }

    const [participantAId, participantBId] = toCanonicalPair(userId, friendId);
    const created = await this.chatRepository.findOrCreateConversation(
      participantAId,
      participantBId,
    );
    const withPeer = await this.chatRepository.findConversationWithPeerForUser(
      created.conversationId,
      userId,
    );
    if (!withPeer) {
      throw new ChatConversationNotFoundError(created.conversationId);
    }

    return {
      conversationId: withPeer.conversationId,
      peer: withPeer.peer,
      lastMessageId: withPeer.lastMessageId,
      lastMessagePreview: withPeer.lastMessagePreview,
      lastMessageAt: withPeer.lastMessageAt,
      unreadCount: withPeer.unreadCount,
      peerLastReadAt: withPeer.peerLastReadAt,
      canSend: true,
      readOnlyReason: null,
      createdAt: withPeer.createdAt,
      updatedAt: withPeer.updatedAt,
    };
  }

  async listConversations(
    userId: string,
    params: { cursor?: string | null; limit?: number; search?: string } = {},
  ): Promise<PaginatedResult<ConversationSummary>> {
    const limit = Math.min(
      Math.max(params.limit ?? CHAT_DEFAULT_PAGE_LIMIT, 1),
      CHAT_MAX_PAGE_LIMIT,
    );
    const cursor = decodeCursor<ConversationCursorPayload>(params.cursor);
    const blocked = await this.blockRepository.getBlockedUsers(userId);
    const excludedPeerIds = blocked.map((b) => b.blockedId);

    const rows = await this.chatRepository.listConversationsForUser({
      userId,
      limit,
      cursor,
      search: params.search?.trim() || undefined,
      excludedPeerIds,
    });

    const hasNextPage = rows.length > limit;
    const pageRows = hasNextPage ? rows.slice(0, limit) : rows;

    const visibleItems: ConversationSummary[] = [];
    for (const row of pageRows) {
      const peerId = row.peer.userId;
      const [blockedEither, friendship] = await Promise.all([
        this.isEitherBlocked(userId, peerId),
        this.friendshipRepository.findAcceptedFriendship(userId, peerId),
      ]);
      if (blockedEither) {
        continue;
      }
      const canSend = Boolean(friendship);
      visibleItems.push({
        conversationId: row.conversationId,
        peer: row.peer,
        lastMessageId: row.lastMessageId,
        lastMessagePreview: row.lastMessagePreview,
        lastMessageAt: row.lastMessageAt,
        unreadCount: row.unreadCount,
        peerLastReadAt: row.peerLastReadAt,
        canSend,
        readOnlyReason: canSend ? null : 'not_friends',
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }

    const lastRow = pageRows.at(-1);
    const nextCursor =
      hasNextPage && lastRow
        ? encodeCursor<ConversationCursorPayload>({
            sortAt: lastRow.lastMessageAt ?? lastRow.createdAt,
            conversationId: lastRow.conversationId,
          })
        : null;

    return {
      items: visibleItems,
      pagination: {
        kind: 'cursor',
        limit,
        nextCursor,
        hasNextPage,
      },
    };
  }

  async listMessages(
    userId: string,
    conversationId: string,
    params: { cursor?: string | null; limit?: number } = {},
  ): Promise<PaginatedResult<DirectMessageItem>> {
    const { peerId } = await this.assertParticipant(conversationId, userId);

    if (await this.isEitherBlocked(userId, peerId)) {
      throw new ChatBlockedError();
    }

    const limit = Math.min(
      Math.max(params.limit ?? CHAT_DEFAULT_PAGE_LIMIT, 1),
      CHAT_MAX_PAGE_LIMIT,
    );
    const cursor = decodeCursor<MessageCursorPayload>(params.cursor);

    const rows = await this.chatRepository.listMessages({
      conversationId,
      limit,
      cursor,
    });

    const hasNextPage = rows.length > limit;
    const pageRows = (hasNextPage ? rows.slice(0, limit) : rows).map(sanitizeMessage);
    const lastRow = pageRows.at(-1);

    return {
      items: pageRows,
      pagination: {
        kind: 'cursor',
        limit,
        nextCursor:
          hasNextPage && lastRow
            ? encodeCursor<MessageCursorPayload>({
                createdAt: lastRow.createdAt,
                messageId: lastRow.messageId,
              })
            : null,
        hasNextPage,
      },
    };
  }

  async sendMessage(
    userId: string,
    conversationId: string,
    params: { content: string; clientMessageId?: string | null },
  ): Promise<{ message: DirectMessageItem; created: boolean; peerId: string }> {
    const trimmed = params.content.trim();
    if (trimmed.length < CHAT_MESSAGE_MIN_LENGTH || trimmed.length > CHAT_MESSAGE_MAX_LENGTH) {
      throw new ChatInvalidContentError();
    }

    const { peerId } = await this.assertParticipant(conversationId, userId);

    if (await this.isEitherBlocked(userId, peerId)) {
      throw new ChatBlockedError();
    }

    const friendship = await this.friendshipRepository.findAcceptedFriendship(userId, peerId);
    if (!friendship) {
      throw new ChatNotFriendsError();
    }

    const { message, created } = await this.chatRepository.createMessage({
      conversationId,
      senderId: userId,
      recipientId: peerId,
      content: trimmed,
      preview: buildPreview(trimmed),
      clientMessageId: params.clientMessageId ?? null,
    });

    return { message: sanitizeMessage(message), created, peerId };
  }

  async markConversationRead(
    userId: string,
    conversationId: string,
  ): Promise<{ conversationId: string; readerId: string; readAt: string; peerId: string }> {
    const { peerId } = await this.assertParticipant(conversationId, userId);
    const readAtIso = new Date().toISOString();
    const { readAt } = await this.chatRepository.markConversationRead({
      conversationId,
      userId,
      readAtIso,
    });

    return {
      conversationId,
      readerId: userId,
      readAt,
      peerId,
    };
  }

  async deleteMessage(
    userId: string,
    messageId: string,
  ): Promise<{ conversationId: string; messageId: string; deletedAt: string; peerId: string }> {
    const existing = await this.chatRepository.findMessageById(messageId);
    if (!existing) {
      throw new ChatMessageNotFoundError(messageId);
    }

    const { peerId } = await this.assertParticipant(existing.conversationId, userId);

    if (existing.senderId !== userId) {
      throw new ChatMessageForbiddenError();
    }

    if (existing.deletedAt !== null) {
      return {
        conversationId: existing.conversationId,
        messageId: existing.messageId,
        deletedAt: existing.deletedAt,
        peerId,
      };
    }

    const deletedAtIso = new Date().toISOString();
    const updated = await this.chatRepository.softDeleteMessage({
      messageId,
      deletedAtIso,
    });

    return {
      conversationId: existing.conversationId,
      messageId: existing.messageId,
      deletedAt: updated?.deletedAt ?? deletedAtIso,
      peerId,
    };
  }

  async getUnreadCount(userId: string): Promise<{ totalUnread: number }> {
    const blocked = await this.blockRepository.getBlockedUsers(userId);
    const excludedPeerIds = blocked.map((b) => b.blockedId);
    const totalUnread = await this.chatRepository.getTotalUnreadCount(userId, excludedPeerIds);
    return { totalUnread };
  }
}
