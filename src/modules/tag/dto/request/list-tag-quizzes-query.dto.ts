import { ApiPropertyOptional } from '@nestjs/swagger';

import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

import { QUIZ_DIFFICULTIES } from '@/modules/quiz/types/quiz.types';

import type { QuizDifficulty } from '@/modules/quiz/types/quiz.types';

/**
 * Query DTO for `GET /tags/:slug/quizzes`.
 *
 * The tag is already uniquely identified by the path parameter `:slug`,
 * so `tagIds` is intentionally absent.
 */
export class ListTagQuizzesQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque pagination cursor returned by the previous page',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Maximum number of quizzes to return per page (1–100)',
    minimum: 1,
    maximum: 100,
    default: 20,
    example: 20,
    nullable: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Filter by quiz difficulty',
    enum: QUIZ_DIFFICULTIES,
    example: 'medium',
    nullable: true,
  })
  @IsOptional()
  @IsIn(QUIZ_DIFFICULTIES)
  difficulty?: QuizDifficulty;

  @ApiPropertyOptional({
    description: 'Optional category UUID to further narrow quizzes carrying this tag',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID('7')
  categoryId?: string;
}
