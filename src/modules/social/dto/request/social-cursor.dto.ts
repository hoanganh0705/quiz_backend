import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Cursor payload for mutual friends, ordered by (username ASC).
 */
export class MutualCursorPayload {
  @ApiProperty({ description: 'Username for alphabetical ordering', example: 'anh_dev' })
  username!: string;
}

/**
 * Cursor-based query DTO for mutual friends.
 */
export class GetMutualFriendsQueryDto {
  @ApiPropertyOptional({
    description: 'Pagination cursor (base64url-encoded JSON: { username: string })',
    example: 'eyJ1c2VybmFtZSI6ImFuaF9kZXYifQ==',
    required: false,
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ description: 'Items per page', example: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
