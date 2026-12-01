import type {
  ChatMessageDeletedEventPayload,
  ChatMessageEventPayload,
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
}
