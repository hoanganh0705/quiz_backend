import { ApiProperty } from '@nestjs/swagger';

export class FollowedTagItemDto {
  @ApiProperty({ description: 'Tag identifier', format: 'uuid' })
  tagId!: string;

  @ApiProperty({ description: 'Tag name', example: 'JavaScript' })
  name!: string;

  @ApiProperty({ description: 'Kebab-case tag slug', example: 'javascript' })
  slug!: string;

  @ApiProperty({
    description: 'ISO 8601 timestamp when the user followed this tag',
    example: '2025-06-01T12:00:00.000Z',
    required: true,
  })
  followedAt!: string;
}
