import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CategoryResponseDto {
  @ApiProperty({
    description: 'Unique category identifier',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  categoryId!: string;

  @ApiProperty({ description: 'Category name', example: 'General Knowledge' })
  name!: string;

  @ApiPropertyOptional({
    description: 'Category description',
    type: String,
    nullable: true,
    example: 'Test your knowledge across topics',
  })
  description!: string | null;

  @ApiProperty({ description: 'URL-friendly slug', example: 'general-knowledge' })
  slug!: string;

  @ApiPropertyOptional({
    description: 'Category cover image URL',
    type: String,
    format: 'uri',
    nullable: true,
  })
  imageUrl!: string | null;

  @ApiProperty({
    description: 'Creation timestamp (ISO 8601)',
    example: '2025-01-15T08:30:00.000Z',
  })
  createdAt!: string;

  @ApiProperty({
    description: 'Last update timestamp (ISO 8601)',
    example: '2025-06-01T12:00:00.000Z',
  })
  updatedAt!: string;

  @ApiPropertyOptional({
    description: 'Number of users following this category',
    example: 42,
  })
  followerCount?: number;

  @ApiPropertyOptional({
    description: 'Number of published quizzes in this category',
    example: 18,
  })
  quizCount?: number;
}
