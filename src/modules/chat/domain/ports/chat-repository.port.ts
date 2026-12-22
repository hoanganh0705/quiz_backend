import type {
  ChatPeerSummary,
  ConversationCursorPayload,
  DirectMessageItem,
  DirectMessageReaction,
  MessageCursorPayload,
} from '../types';

export const CHAT_REPOSITORY_PORT = Symbol('CHAT_REPOSITORY_PORT');

export interface ConversationRecord {
  readonly conversationId: string;
  readonly participantAId: string;
  readonly participantBId: string;
  readonly lastMessageId: string | null;
  readonly lastMessagePreview: string | null;
  readonly lastMessageAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ConversationWithPeerRow {
  readonly conversationId: string;
  readonly participantAId: string;
  readonly participantBId: string;
  readonly lastMessageId: string | null;
  readonly lastMessagePreview: string | null;
  readonly lastMessageAt: string | null;
  readonly unreadCount: number;
  readonly peerLastReadAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly peer: ChatPeerSummary;
}

export interface ChatRepositoryPort {
  findOrCreateConversation(
    participantAId: string,
    participantBId: string,
  ): Promise<ConversationRecord>;

  findConversationById(conversationId: string): Promise<ConversationRecord | null>;

  findConversationWithPeerForUser(
    conversationId: string,
    userId: string,
  ): Promise<ConversationWithPeerRow | null>;

  listConversationsForUser(params: {
    userId: string;
    limit: number;
    cursor?: ConversationCursorPayload | null;
    search?: string;
    excludedPeerIds?: readonly string[];
  }): Promise<ConversationWithPeerRow[]>;

  listMessages(params: {
    conversationId: string;
    limit: number;
    cursor?: MessageCursorPayload | null;
  }): Promise<DirectMessageItem[]>;

  createMessage(params: {
    conversationId: string;
    senderId: string;
    recipientId: string;
    content: string;
    preview: string;
    clientMessageId?: string | null;
  }): Promise<{ message: DirectMessageItem; created: boolean }>;

  markConversationRead(params: {
    conversationId: string;
    userId: string;
    readAtIso: string;
  }): Promise<{ readAt: string }>;

  findMessageById(messageId: string): Promise<DirectMessageItem | null>;

  softDeleteMessage(params: {
    messageId: string;
    deletedAtIso: string;
  }): Promise<DirectMessageItem | null>;

  toggleMessageReaction(params: {
    messageId: string;
    userId: string;
    emoji: string;
  }): Promise<{ reactions: DirectMessageReaction[]; added: boolean }>;

  getTotalUnreadCount(userId: string, excludedPeerIds?: readonly string[]): Promise<number>;
}
