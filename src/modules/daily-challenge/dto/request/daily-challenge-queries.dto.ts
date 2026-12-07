import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/**
 * Cursor + limit for `GET /daily-challenge/history`.
 */
export class DailyChallengeHistoryQueryDto {
  @ApiPropertyOptional({
    description: 'Opaque cursor for the next page',
    example:
      'eyJkYXRlIjoiMjAyNi0wOC0wOVQwMDowMDowMC4wMDBaIiwiaWQiOiI3NzBlODQwMC0yZTJiLTcxZDQtYTcxNi00NDY2NTU0NDAwMDAifQ',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Page size',
    minimum: 1,
    maximum: 100,
    default: 5,
    example: 5,
    nullable: true,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * Body for `POST /daily-challenge/answer`.
 */
export class DailyChallengeAnswerDto {
  @ApiProperty({
    description: '0-indexed position of the question being answered',
    example: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  questionIndex!: number;

  @ApiPropertyOptional({
    description: 'Selected option identifier (UUIDv7) — null for skipped questions',
    type: String,
    format: 'uuid',
    nullable: true,
    example: '550e8400-e29b-71d4-a716-446655440000',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @ValidateIf((_obj, value) => value !== null && value !== undefined)
  @IsUUID()
  selectedOptionId?: string | null;
}

export { DailyChallengeAnswerDto as DailyChallengeAnswerQueryDto };
