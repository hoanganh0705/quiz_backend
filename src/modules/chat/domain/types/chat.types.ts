export const CHAT_MESSAGE_MIN_LENGTH = 1;
export const CHAT_MESSAGE_MAX_LENGTH = 2000;
export const CHAT_PREVIEW_MAX_LENGTH = 120;
export const CHAT_DEFAULT_PAGE_LIMIT = 30;
export const CHAT_MAX_PAGE_LIMIT = 100;

export const CHAT_WS_NAMESPACE = '/chat';

export const CHAT_WS_EVENTS = {
  MESSAGE: 'chat:message',
  READ: 'chat:read',
  MESSAGE_DELETED: 'chat:message_deleted',
  REACTION: 'chat:reaction',
  TYPING: 'chat:typing',
  PRESENCE: 'chat:presence',
  PRESENCE_SYNC: 'chat:presence_sync',
  PING: 'ping',
} as const;

export type ChatReadOnlyReason = 'not_friends' | 'blocked';

export interface ChatPeerSummary {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
}

export interface ConversationSummary {
  readonly conversationId: string;
  readonly peer: ChatPeerSummary;
  readonly lastMessageId: string | null;
  readonly lastMessagePreview: string | null;
  readonly lastMessageAt: string | null;
  readonly unreadCount: number;
  readonly peerLastReadAt: string | null;
  readonly canSend: boolean;
  readonly readOnlyReason: ChatReadOnlyReason | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DirectMessageReaction {
  readonly emoji: string;
  readonly userId: string;
  readonly createdAt: string;
}

export interface DirectMessageItem {
  readonly messageId: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly clientMessageId: string | null;
  readonly content: string;
  readonly deletedAt: string | null;
  readonly createdAt: string;
  readonly reactions?: readonly DirectMessageReaction[];
}

export interface ConversationCursorPayload {
  readonly sortAt: string;
  readonly conversationId: string;
}

export interface MessageCursorPayload {
  readonly createdAt: string;
  readonly messageId: string;
}

export interface ChatMessageEventPayload {
  readonly conversationId: string;
  readonly message: DirectMessageItem;
}

export interface ChatReadEventPayload {
  readonly conversationId: string;
  readonly readerId: string;
  readonly readAt: string;
}

export interface ChatMessageDeletedEventPayload {
  readonly conversationId: string;
  readonly messageId: string;
  readonly deletedAt: string;
}

export interface ChatMessageReactionEventPayload {
  readonly conversationId: string;
  readonly messageId: string;
  readonly reactions: readonly DirectMessageReaction[];
}

export interface ChatTypingEventPayload {
  readonly conversationId: string;
  readonly userId: string;
  readonly isTyping: boolean;
}

export interface ChatPresenceEventPayload {
  readonly userId: string;
  readonly online: boolean;
}
