import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { PaginatedResult } from '@/common/responses/paginated-result';
import type { ConversationSummary, DirectMessageItem } from '../../domain/types';
import { DirectMessageReaction } from '../../domain/types/chat.types';

@Injectable()
export class ChatPresenter {
  private static readonly ok = <T>(payload: T): ApiResponseEnvelope<T> => ApiResponse.ok(payload);

  readonly startConversation = ChatPresenter.ok<ConversationSummary>;
  readonly listConversations = (payload: PaginatedResult<ConversationSummary>) =>
    ApiResponse.page(payload.items, payload.pagination);
  readonly listMessages = (payload: PaginatedResult<DirectMessageItem>) =>
    ApiResponse.page(payload.items, payload.pagination);
  readonly sendMessage = ChatPresenter.ok<DirectMessageItem>;
  readonly markConversationRead = ChatPresenter.ok<{ conversationId: string; readAt: string }>;
  readonly deleteMessage = ChatPresenter.ok<{
    conversationId: string;
    messageId: string;
    deletedAt: string;
  }>;
  readonly toggleReaction = ChatPresenter.ok<{
    conversationId: string;
    messageId: string;
    reactions: DirectMessageReaction[];
  }>;
  readonly getUnreadCount = ChatPresenter.ok<{ totalUnread: number }>;
}
