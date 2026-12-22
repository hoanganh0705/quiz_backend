import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BlockedUserDto {
  @ApiProperty({
    description: 'Identifier of the blocked user',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  blockedId!: string;

  @ApiPropertyOptional({
    description: 'Username of the blocked user',
    example: 'troll_user',
  })
  username?: string;

  @ApiPropertyOptional({
    description: 'Display name of the blocked user',
    example: 'Troll User',
    nullable: true,
  })
  displayName?: string | null;

  @ApiPropertyOptional({
    description: 'Avatar URL of the blocked user',
    format: 'uri',
    example: 'https://example.com/avatars/troll.jpg',
    nullable: true,
  })
  avatarUrl?: string | null;

  @ApiPropertyOptional({
    description: 'Reason provided when blocking',
    example: 'Harassment',
    nullable: true,
  })
  reason!: string | null;

  @ApiPropertyOptional({
    description: 'Timestamp when the user was blocked (ISO 8601)',
    example: '2025-06-01T10:00:00.000Z',
  })
  createdAt?: string;
}
