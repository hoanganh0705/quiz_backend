import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import {
  CHAT_DEFAULT_PAGE_LIMIT,
  CHAT_MAX_PAGE_LIMIT,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_MESSAGE_MIN_LENGTH,
} from '../../domain/types';

export class ListConversationsQueryDto {
  @ApiPropertyOptional({ description: 'Opaque cursor for pagination' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: CHAT_MAX_PAGE_LIMIT,
    default: CHAT_DEFAULT_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CHAT_MAX_PAGE_LIMIT)
  limit?: number;

  @ApiPropertyOptional({ description: 'Filter conversations by peer username or display name' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  q?: string;
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ description: 'Opaque cursor for pagination' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: CHAT_MAX_PAGE_LIMIT,
    default: CHAT_DEFAULT_PAGE_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CHAT_MAX_PAGE_LIMIT)
  limit?: number;
}

export class SendMessageDto {
  @ApiProperty({
    description: 'Plain-text message body',
    minLength: CHAT_MESSAGE_MIN_LENGTH,
    maxLength: CHAT_MESSAGE_MAX_LENGTH,
  })
  @IsString()
  @MinLength(CHAT_MESSAGE_MIN_LENGTH)
  @MaxLength(CHAT_MESSAGE_MAX_LENGTH)
  content!: string;

  @ApiPropertyOptional({
    description: 'Client-generated UUIDv4 for idempotent retries and optimistic UI deduplication',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  clientMessageId?: string;
}

export class ToggleReactionDto {
  @ApiProperty({
    description: 'Emoji reaction to toggle on the message',
    example: '❤️',
    minLength: 1,
    maxLength: 16,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(16)
  emoji!: string;
}
