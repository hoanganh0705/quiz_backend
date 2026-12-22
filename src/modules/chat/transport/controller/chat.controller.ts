import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { CHAT_THROTTLE_VALUES } from '@/core/config';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiCreatedResource, ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';

import { ChatApplicationService } from '../../application/chat-application.service';
import {
  ListConversationsQueryDto,
  ListMessagesQueryDto,
  SendMessageDto,
  ToggleReactionDto,
} from '../../dto/request';
import {
  ChatUnreadCountDto,
  ConversationSummaryDto,
  DeleteMessageResponseDto,
  DirectMessageDto,
  MarkReadResponseDto,
  ToggleReactionResponseDto,
} from '../../dto/response';
import { ChatPresenter } from '../presenters/chat.presenter';

import type { JwtPayload } from '@/common/guards/jwt.guard';

const throttle = (bucket: keyof typeof CHAT_THROTTLE_VALUES): MethodDecorator =>
  Throttle({ default: CHAT_THROTTLE_VALUES[bucket] });

@ApiTags('chat')
@ApiBearerAuth()
@Controller('chat')
export class ChatController {
  constructor(
    private readonly chatService: ChatApplicationService,
    private readonly presenter: ChatPresenter,
  ) {}

  @throttle('listConversations')
  @Get('conversations')
  @ApiOperation({ summary: 'List 1-on-1 conversations for the authenticated user' })
  @ApiOkResourceList(ConversationSummaryDto, 'cursor', {
    description: 'Conversations returned',
  })
  async listConversations(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListConversationsQueryDto,
  ) {
    const result = await this.chatService.listConversations(user.sub, {
      cursor: query.cursor,
      limit: query.limit,
      search: query.q,
    });
    return this.presenter.listConversations(result);
  }

  @throttle('startConversation')
  @Post('conversations/with/:friendId')
  @ApiOperation({ summary: 'Get or create a 1-on-1 conversation with an accepted friend' })
  @ApiParam({ name: 'friendId', format: 'uuid' })
  @ApiCreatedResource(ConversationSummaryDto, {
    description: 'Conversation created or returned',
  })
  async startConversation(
    @CurrentUser() user: JwtPayload,
    @Param('friendId', ParseUUIDPipe) friendId: string,
  ) {
    const conversation = await this.chatService.startConversation(user.sub, friendId);
    return this.presenter.startConversation(conversation);
  }

  @throttle('listMessages')
  @Get('conversations/:conversationId/messages')
  @ApiOperation({ summary: 'List cursor-paginated messages in a conversation' })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOkResourceList(DirectMessageDto, 'cursor', {
    description: 'Messages returned',
  })
  async listMessages(
    @CurrentUser() user: JwtPayload,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    const result = await this.chatService.listMessages(user.sub, conversationId, {
      cursor: query.cursor,
      limit: query.limit,
    });
    return this.presenter.listMessages(result);
  }

  @throttle('sendMessage')
  @Post('conversations/:conversationId/messages')
  @ApiOperation({ summary: 'Send a direct message to a friend in a conversation' })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiCreatedResource(DirectMessageDto, {
    description: 'Message sent',
  })
  async sendMessage(
    @CurrentUser() user: JwtPayload,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
    @Body() dto: SendMessageDto,
  ) {
    const message = await this.chatService.sendMessage(user.sub, conversationId, {
      content: dto.content,
      clientMessageId: dto.clientMessageId,
    });
    return this.presenter.sendMessage(message);
  }

  @throttle('markRead')
  @Post('conversations/:conversationId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark a conversation as read up to now' })
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOkResource(MarkReadResponseDto, {
    description: 'Conversation marked as read',
  })
  async markConversationRead(
    @CurrentUser() user: JwtPayload,
    @Param('conversationId', ParseUUIDPipe) conversationId: string,
  ) {
    const result = await this.chatService.markConversationRead(user.sub, conversationId);
    return this.presenter.markConversationRead(result);
  }

  @throttle('deleteMessage')
  @Delete('messages/:messageId')
  @ApiOperation({ summary: 'Soft-delete your own direct message' })
  @ApiParam({ name: 'messageId', format: 'uuid' })
  @ApiOkResource(DeleteMessageResponseDto, {
    description: 'Message deleted',
  })
  async deleteMessage(
    @CurrentUser() user: JwtPayload,
    @Param('messageId', ParseUUIDPipe) messageId: string,
  ) {
    const result = await this.chatService.deleteMessage(user.sub, messageId);
    return this.presenter.deleteMessage(result);
  }

  @throttle('sendMessage')
  @Post('messages/:messageId/reactions')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Toggle an emoji reaction on a direct message' })
  @ApiParam({ name: 'messageId', format: 'uuid' })
  @ApiOkResource(ToggleReactionResponseDto, {
    description: 'Reaction toggled',
  })
  async toggleReaction(
    @CurrentUser() user: JwtPayload,
    @Param('messageId', ParseUUIDPipe) messageId: string,
    @Body() dto: ToggleReactionDto,
  ) {
    const result = await this.chatService.toggleReaction(user.sub, messageId, dto.emoji);
    return this.presenter.toggleReaction(result);
  }

  @throttle('getUnreadCount')
  @Get('unread-count')
  @ApiOperation({ summary: 'Get total unread direct message count for the authenticated user' })
  @ApiOkResource(ChatUnreadCountDto, {
    description: 'Total unread count returned',
  })
  async getUnreadCount(@CurrentUser() user: JwtPayload) {
    const result = await this.chatService.getUnreadCount(user.sub);
    return this.presenter.getUnreadCount(result);
  }
}
