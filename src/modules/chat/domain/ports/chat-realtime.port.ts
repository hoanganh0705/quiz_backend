import type {
  ChatMessageDeletedEventPayload,
  ChatMessageEventPayload,
  ChatMessageReactionEventPayload,
  ChatReadEventPayload,
} from '../types';

export const CHAT_REALTIME_PORT = Symbol('CHAT_REALTIME_PORT');

export interface ChatRealtimePort {
  emitMessage(recipientIds: readonly string[], payload: ChatMessageEventPayload): void;
  emitRead(recipientIds: readonly string[], payload: ChatReadEventPayload): void;
  emitMessageDeleted(
    recipientIds: readonly string[],
    payload: ChatMessageDeletedEventPayload,
  ): void;
  emitReaction(recipientIds: readonly string[], payload: ChatMessageReactionEventPayload): void;
}
