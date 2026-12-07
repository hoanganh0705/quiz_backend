import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import type { QuizDifficulty, QuizVersionStatus } from '@/modules/quiz/types/quiz.types';
import { QuizQuestionAuthorDto } from './quiz-question-author.dto';
import { QuizQuestionPlayerDto } from './quiz-question-player.dto';

/**
 * Author-only version detail response (used by `GET /quizzes/:id/versions/:versionId`).
 * Includes the full question list with `isCorrect` flags.
 */
export class QuizVersionDetailResponseDto {
  @ApiProperty({
    description: 'Quiz version identifier',
    example: '550e8400-e29b-71d4-a716-446655440000',
  })
  quizVersionId!: string;

  @ApiProperty({
    description: 'Parent quiz identifier',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  quizId!: string;

  @ApiProperty({ description: 'Sequential version number', example: 1 })
  versionNumber!: number;

  @ApiProperty({
    description: 'Version lifecycle status',
    enum: ['draft', 'published', 'archived'],
    example: 'draft',
  })
  status!: QuizVersionStatus;

  @ApiProperty({ description: 'Version title', example: 'JavaScript Fundamentals v2' })
  title!: string;

  @ApiPropertyOptional({
    description: 'Version description',
    type: String,
    example: 'Updated draft with additional DOM questions',
    nullable: true,
  })
  description!: string | null;

  @ApiProperty({ description: 'Passing score percent required to pass', example: 70 })
  passingScorePercent!: number;

  @ApiProperty({ description: 'Time limit in milliseconds', example: 600000 })
  durationMs!: number;

  @ApiProperty({
    description:
      'Questions included in this version (author view — includes `isCorrect` on each option)',
    type: () => [QuizQuestionAuthorDto],
  })
  questions!: QuizQuestionAuthorDto[];

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2026-07-13 09:11:05.026+00',
  })
  createdAt!: string;

  @ApiProperty({
    description: 'Last update timestamp',
    example: '2026-07-13 09:11:05.026+00',
  })
  updatedAt!: string;
}

export class QuizVersionResponseDto {
  @ApiProperty({
    description: 'Unique quiz version identifier',
    example: '550e8400-e29b-71d4-a716-446655440000',
  })
  quizVersionId!: string;

  @ApiProperty({
    description: 'Parent quiz identifier',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  quizId!: string;

  @ApiProperty({ description: 'Sequential version number', example: 1 })
  versionNumber!: number;

  @ApiProperty({
    description: 'Version lifecycle status',
    enum: ['draft', 'published', 'archived'],
    example: 'draft',
  })
  status!: QuizVersionStatus;

  @ApiProperty({
    description: 'Difficulty level',
    enum: ['easy', 'medium', 'hard'],
    example: 'medium',
  })
  difficulty!: QuizDifficulty;

  @ApiProperty({ description: 'Time limit in milliseconds', example: 600000 })
  durationMs!: number;

  @ApiProperty({ description: 'Minimum score percent to pass', example: 70 })
  passingScorePercent!: number;

  @ApiProperty({ description: 'XP reward for passing', example: 100 })
  rewardXp!: number;

  @ApiProperty({
    description: 'Total question count for this version',
    example: 12,
  })
  questionCount!: number;

  @ApiPropertyOptional({ description: 'Creator user identifier', type: String, nullable: true })
  creatorId!: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2026-07-13 09:11:05.026+00',
  })
  createdAt!: string;

  @ApiPropertyOptional({
    description: 'Timestamp when version was published',
    type: String,
    nullable: true,
    example: '2026-07-12 15:06:24.891+00',
  })
  publishedAt!: string | null;

  @ApiPropertyOptional({
    description: 'Timestamp when version was archived',
    type: String,
    nullable: true,
    example: null,
  })
  archivedAt!: string | null;

  @ApiProperty({
    description: 'Last update timestamp',
    example: '2026-07-13 09:11:05.026+00',
  })
  updatedAt!: string;

  @ApiPropertyOptional({
    description:
      'Questions included in this version (only populated when version detail is requested; ' +
      'author view — includes `isCorrect` on each option)',
    type: () => [QuizQuestionAuthorDto],
    nullable: true,
  })
  questions?: QuizQuestionAuthorDto[];
}

export class QuizPublishedVersionPlayerResponseDto extends OmitType(QuizVersionResponseDto, [
  'questions',
] as const) {
  @ApiPropertyOptional({
    description:
      'Questions included in this published version (player view — `isCorrect` is intentionally omitted)',
    type: () => [QuizQuestionPlayerDto],
    nullable: true,
  })
  questions?: QuizQuestionPlayerDto[];
}
