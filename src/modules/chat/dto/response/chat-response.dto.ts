import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import type { ChatReadOnlyReason } from '../../domain/types';

export class ChatPeerSummaryDto {
  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  username!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  displayName!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  avatarUrl!: string | null;
}

export class ConversationSummaryDto {
  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty({ type: ChatPeerSummaryDto })
  peer!: ChatPeerSummaryDto;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  lastMessageId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  lastMessagePreview!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  lastMessageAt!: string | null;

  @ApiProperty()
  unreadCount!: number;

  @ApiPropertyOptional({ type: String, nullable: true })
  peerLastReadAt!: string | null;

  @ApiProperty()
  canSend!: boolean;

  @ApiPropertyOptional({
    enum: ['not_friends', 'blocked'],
    nullable: true,
  })
  readOnlyReason!: ChatReadOnlyReason | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class DirectMessageReactionDto {
  @ApiProperty({ example: '❤️' })
  emoji!: string;

  @ApiProperty({ format: 'uuid' })
  userId!: string;

  @ApiProperty()
  createdAt!: string;
}

export class DirectMessageDto {
  @ApiProperty({ format: 'uuid' })
  messageId!: string;

  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty({ format: 'uuid' })
  senderId!: string;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  clientMessageId!: string | null;

  @ApiProperty()
  content!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  deletedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiPropertyOptional({ type: [DirectMessageReactionDto] })
  reactions?: DirectMessageReactionDto[];
}

export class MarkReadResponseDto {
  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty()
  readAt!: string;
}

export class DeleteMessageResponseDto {
  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty({ format: 'uuid' })
  messageId!: string;

  @ApiProperty()
  deletedAt!: string;
}

export class ToggleReactionResponseDto {
  @ApiProperty({ format: 'uuid' })
  conversationId!: string;

  @ApiProperty({ format: 'uuid' })
  messageId!: string;

  @ApiProperty({ type: [DirectMessageReactionDto] })
  reactions!: DirectMessageReactionDto[];
}

export class ChatUnreadCountDto {
  @ApiProperty()
  totalUnread!: number;
}
