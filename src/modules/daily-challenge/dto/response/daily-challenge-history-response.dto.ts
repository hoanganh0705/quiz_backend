import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { CursorPagination } from '@/common/responses/pagination';
import { DailyChallengeStreakFreezeDto } from './daily-challenge-response.dto';

export class DailyChallengeHistoryItemDto {
  @ApiProperty({
    description: 'Challenge date (YYYY-MM-DD, UTC)',
    example: '2026-08-09',
  })
  date!: string;

  @ApiProperty({
    description: 'Quiz identifier for the day',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  quizId!: string;

  @ApiProperty({
    description: 'Quiz title rendered on the history row',
    example: 'JavaScript Fundamentals',
  })
  quizTitle!: string;

  @ApiProperty({
    description: 'Quiz slug for deep-linking',
    example: 'javascript-fundamentals',
  })
  slug!: string;

  @ApiProperty({
    description: 'Difficulty surfaced on the history row',
    example: 'medium',
    enum: ['easy', 'medium', 'hard'],
  })
  difficulty!: 'easy' | 'medium' | 'hard';

  @ApiProperty({
    description: 'Best-score percentage the user achieved on the day (0–100)',
    example: 92.5,
  })
  score!: number;

  @ApiProperty({
    description: '1-indexed global rank the user achieved on the day',
    example: 7,
  })
  rank!: number;
}

export class DailyChallengeHistoryResponseDto {
  @ApiProperty({
    description: 'History rows, newest first',
    type: () => [DailyChallengeHistoryItemDto],
  })
  items!: DailyChallengeHistoryItemDto[];

  @ApiProperty({ description: 'Cursor pagination metadata', type: () => CursorPagination })
  pagination!: CursorPagination;
}

export class DailyChallengeAnswerResponseDto {
  @ApiProperty({ description: 'Whether the submitted answer is correct', example: true })
  correct!: boolean;

  @ApiProperty({
    description: '0-indexed position of the next question; equals `totalQuestions` when complete',
    example: 3,
  })
  nextQuestionIndex!: number;

  @ApiProperty({ description: 'Total questions in the day', example: 12 })
  totalQuestions!: number;

  @ApiProperty({ description: 'Whether the attempt is now complete', example: false })
  completed!: boolean;

  @ApiProperty({
    description: 'Final score percentage (only set when `completed === true`)',
    example: 91.6,
    nullable: true,
  })
  scorePercent!: number | null;

  @ApiPropertyOptional({
    description: 'Optional overall explanation for the answered question',
    type: String,
    nullable: true,
    example: null,
  })
  explanation?: string | null;

  @ApiPropertyOptional({
    description: 'Optional explanation for the specific option the user selected',
    type: String,
    nullable: true,
    example: null,
  })
  selectedOptionExplanation?: string | null;

  @ApiPropertyOptional({
    description: 'Optional explanation for the correct answer option',
    type: String,
    nullable: true,
    example: null,
  })
  correctOptionExplanation?: string | null;

  @ApiPropertyOptional({
    description: 'Updated Daily Challenge streak (populated when `completed === true`)',
    type: Number,
    nullable: true,
    example: 3,
  })
  streak?: number | null;

  @ApiPropertyOptional({
    description:
      'Updated Streak Freeze inventory and newly earned milestone (populated when `completed === true`)',
    type: () => DailyChallengeStreakFreezeDto,
    nullable: true,
  })
  streakFreeze?: DailyChallengeStreakFreezeDto | null;
}
