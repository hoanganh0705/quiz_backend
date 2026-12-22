import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { CHAT_REALTIME_PORT } from '../domain/ports';
import { ChatService } from '../domain/services/chat.service';

import type { PaginatedResult } from '@/common/responses/paginated-result';
import type { ChatRealtimePort } from '../domain/ports';
import type {
  ConversationSummary,
  DirectMessageItem,
  DirectMessageReaction,
} from '../domain/types';

@Injectable()
export class ChatApplicationService {
  constructor(
    private readonly chatService: ChatService,
    @Inject(CHAT_REALTIME_PORT)
    private readonly realtime: ChatRealtimePort,
    @InjectPinoLogger(ChatApplicationService.name)
    private readonly logger: PinoLogger,
  ) {}

  async startConversation(userId: string, friendId: string): Promise<ConversationSummary> {
    const conversation = await this.chatService.startConversation(userId, friendId);
    this.logger.info({
      event: 'chat_conversation_started',
      userId,
      friendId,
      conversationId: conversation.conversationId,
    });
    return conversation;
  }

  async listConversations(
    userId: string,
    params: { cursor?: string | null; limit?: number; search?: string } = {},
  ): Promise<PaginatedResult<ConversationSummary>> {
    return this.chatService.listConversations(userId, params);
  }

  async listMessages(
    userId: string,
    conversationId: string,
    params: { cursor?: string | null; limit?: number } = {},
  ): Promise<PaginatedResult<DirectMessageItem>> {
    return this.chatService.listMessages(userId, conversationId, params);
  }

  async sendMessage(
    userId: string,
    conversationId: string,
    params: { content: string; clientMessageId?: string | null },
  ): Promise<DirectMessageItem> {
    const { message, created, peerId } = await this.chatService.sendMessage(
      userId,
      conversationId,
      params,
    );

    if (created) {
      this.realtime.emitMessage([peerId, userId], {
        conversationId,
        message,
      });
    }

    this.logger.info({
      event: 'chat_message_sent',
      userId,
      peerId,
      conversationId,
      messageId: message.messageId,
      deduplicated: !created,
    });

    return message;
  }

  async markConversationRead(
    userId: string,
    conversationId: string,
  ): Promise<{ conversationId: string; readAt: string }> {
    const result = await this.chatService.markConversationRead(userId, conversationId);
    this.realtime.emitRead([result.peerId, userId], {
      conversationId: result.conversationId,
      readerId: result.readerId,
      readAt: result.readAt,
    });
    return {
      conversationId: result.conversationId,
      readAt: result.readAt,
    };
  }

  async deleteMessage(
    userId: string,
    messageId: string,
  ): Promise<{ conversationId: string; messageId: string; deletedAt: string }> {
    const result = await this.chatService.deleteMessage(userId, messageId);
    this.realtime.emitMessageDeleted([result.peerId, userId], {
      conversationId: result.conversationId,
      messageId: result.messageId,
      deletedAt: result.deletedAt,
    });
    return {
      conversationId: result.conversationId,
      messageId: result.messageId,
      deletedAt: result.deletedAt,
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
  }> {
    const result = await this.chatService.toggleReaction(userId, messageId, emoji);
    this.realtime.emitReaction([result.peerId, userId], {
      conversationId: result.conversationId,
      messageId: result.messageId,
      reactions: result.reactions,
    });
    return {
      conversationId: result.conversationId,
      messageId: result.messageId,
      reactions: result.reactions,
    };
  }

  async getUnreadCount(userId: string): Promise<{ totalUnread: number }> {
    return this.chatService.getUnreadCount(userId);
  }
}
