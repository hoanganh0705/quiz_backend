import { ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class TrendingPopularQuizzesQueryDto {
  @ApiPropertyOptional({
    description: 'Maximum number of quizzes to return (1–100)',
    minimum: 1,
    maximum: 100,
    default: 10,
    example: 10,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Filter by category UUID',
    format: 'uuid',
    example: '550e8400-e29b-71d4-a716-446655440000',
  })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}
