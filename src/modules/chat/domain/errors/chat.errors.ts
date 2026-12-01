import { BaseDomainException } from '@/common/errors/base-domain.exception';

/**
 * Chat-module namespace marker for 1-on-1 chat domain exceptions.
 */
export abstract class ChatError extends BaseDomainException {}

export class ChatNotFriendsError extends ChatError {
  readonly code = 'CHAT_NOT_FRIENDS';

  constructor() {
    super('You can only message accepted friends');
  }
}

export class ChatBlockedError extends ChatError {
  readonly code = 'CHAT_BLOCKED';

  constructor() {
    super('Messaging is unavailable because one of you has blocked the other');
  }
}

export class ChatConversationNotFoundError extends ChatError {
  readonly code = 'CHAT_CONVERSATION_NOT_FOUND';

  constructor(conversationId: string) {
    super(`Conversation not found: ${conversationId}`);
  }
}

export class ChatMessageNotFoundError extends ChatError {
  readonly code = 'CHAT_MESSAGE_NOT_FOUND';

  constructor(messageId: string) {
    super(`Message not found: ${messageId}`);
  }
}

export class ChatMessageForbiddenError extends ChatError {
  readonly code = 'CHAT_MESSAGE_FORBIDDEN';

  constructor() {
    super('You can only delete your own messages');
  }
}

export class ChatInvalidContentError extends ChatError {
  readonly code = 'CHAT_INVALID_CONTENT';

  constructor(reason = 'Message content must be between 1 and 2000 characters') {
    super(reason);
  }
}
