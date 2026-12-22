import { Inject, Injectable } from '@nestjs/common';

import {
  decodeBase64JsonCursor,
  encodeBase64JsonCursor,
  isIsoDateString,
  isUuid,
} from '@/common/utils/cursor.util';

import { BLOCK_REPOSITORY_PORT, FRIENDSHIP_REPOSITORY_PORT } from '@/modules/social/domain/ports';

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
import type { BlockRepositoryPort, FriendshipRepositoryPort } from '@/modules/social/domain/ports';
import type { ChatRepositoryPort, ConversationRecord } from '../ports';
import type {
  ConversationCursorPayload,
  ConversationSummary,
  DirectMessageItem,
  DirectMessageReaction,
  MessageCursorPayload,
} from '../types';

function encodeCursor(payload: Record<string, unknown>): string {
  return encodeBase64JsonCursor(payload);
}

function decodeConversationCursor(raw?: string | null): ConversationCursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = decodeBase64JsonCursor<ConversationCursorPayload>(raw);
    if (isIsoDateString(parsed.sortAt) && isUuid(parsed.conversationId)) {
      return { sortAt: parsed.sortAt, conversationId: parsed.conversationId };
    }
    return null;
  } catch {
    return null;
  }
}

function decodeMessageCursor(raw?: string | null): MessageCursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = decodeBase64JsonCursor<MessageCursorPayload>(raw);
    if (isIsoDateString(parsed.createdAt) && isUuid(parsed.messageId)) {
      return { createdAt: parsed.createdAt, messageId: parsed.messageId };
    }
    return null;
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

function stripReplyPrefix(content: string): string {
  const withId = content.match(/^> \[reply:[^\]]+\] [^\n]+\n\n([\s\S]*)$/);
  if (withId) return withId[1] ?? content;
  const legacy = content.match(/^> Replying to [^:\n]+: [^\n]+\n\n([\s\S]*)$/);
  if (legacy) return legacy[1] ?? content;
  return content;
}

function buildPreview(content: string): string {
  const collapsed = stripReplyPrefix(content).replace(/\s+/g, ' ').trim();
  if (collapsed.length <= CHAT_PREVIEW_MAX_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, CHAT_PREVIEW_MAX_LENGTH - 1)}…`;
}

function sanitizeMessage(message: DirectMessageItem): DirectMessageItem {
  if (message.deletedAt !== null) {
    return { ...message, content: '', reactions: [] };
  }
  return { ...message, reactions: message.reactions ?? [] };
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
    const cursor = decodeConversationCursor(params.cursor);
    const excludedPeerIds =
      typeof this.blockRepository.getBlockedPeerIds === 'function'
        ? await this.blockRepository.getBlockedPeerIds(userId)
        : (await this.blockRepository.getBlockedUsers(userId)).map((b) => b.blockedId);
    const excludedPeerSet = new Set(excludedPeerIds);

    const rows = await this.chatRepository.listConversationsForUser({
      userId,
      limit,
      cursor,
      search: params.search?.trim() || undefined,
      excludedPeerIds,
    });

    const hasNextPage = rows.length > limit;
    const pageRows = hasNextPage ? rows.slice(0, limit) : rows;
    const peerIds = pageRows.map((row) => row.peer.userId);

    const acceptedFriendIds =
      typeof this.friendshipRepository.getAcceptedFriendIdsAmong === 'function'
        ? await this.friendshipRepository.getAcceptedFriendIdsAmong(userId, peerIds)
        : new Set(
            (
              await Promise.all(
                peerIds.map(async (peerId) =>
                  (await this.friendshipRepository.findAcceptedFriendship(userId, peerId))
                    ? peerId
                    : null,
                ),
              )
            ).filter((id): id is string => id !== null),
          );

    const visibleItems: ConversationSummary[] = [];
    for (const row of pageRows) {
      const peerId = row.peer.userId;
      if (excludedPeerSet.has(peerId)) {
        continue;
      }
      if (
        typeof this.blockRepository.getBlockedPeerIds !== 'function' &&
        (await this.isEitherBlocked(userId, peerId))
      ) {
        continue;
      }
      const canSend = acceptedFriendIds.has(peerId);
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
        ? encodeCursor({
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
    const cursor = decodeMessageCursor(params.cursor);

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
            ? encodeCursor({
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
    if (await this.isEitherBlocked(userId, peerId)) {
      throw new ChatBlockedError();
    }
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
    if (await this.isEitherBlocked(userId, peerId)) {
      throw new ChatBlockedError();
    }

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

  async toggleReaction(
    userId: string,
    messageId: string,
    emoji: string,
  ): Promise<{
    conversationId: string;
    messageId: string;
    reactions: DirectMessageReaction[];
    peerId: string;
  }> {
    const trimmed = emoji.trim();
    if (trimmed.length === 0 || trimmed.length > 16) {
      throw new ChatInvalidContentError('Invalid reaction emoji');
    }

    const existing = await this.chatRepository.findMessageById(messageId);
    if (!existing || existing.deletedAt !== null) {
      throw new ChatMessageNotFoundError(messageId);
    }

    const { peerId } = await this.assertParticipant(existing.conversationId, userId);
    if (await this.isEitherBlocked(userId, peerId)) {
      throw new ChatBlockedError();
    }

    const { reactions } = await this.chatRepository.toggleMessageReaction({
      messageId,
      userId,
      emoji: trimmed,
    });

    return {
      conversationId: existing.conversationId,
      messageId: existing.messageId,
      reactions,
      peerId,
    };
  }

  async getUnreadCount(userId: string): Promise<{ totalUnread: number }> {
    const excludedPeerIds =
      typeof this.blockRepository.getBlockedPeerIds === 'function'
        ? await this.blockRepository.getBlockedPeerIds(userId)
        : (await this.blockRepository.getBlockedUsers(userId)).map((b) => b.blockedId);
    const totalUnread = await this.chatRepository.getTotalUnreadCount(userId, excludedPeerIds);
    return { totalUnread };
  }
}
