import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Author-facing answer option DTO. Includes the `isCorrect` flag and optional
 * `explanation` so quiz authors can verify and edit each option's rationale.
 *
 * For player-facing endpoints, use `QuizAnswerOptionPlayerDto` instead — it
 * omits `isCorrect` and `explanation` to prevent spoilers before/during a quiz attempt.
 */
export class QuizAnswerOptionAuthorDto {
  @ApiProperty({
    description: 'Unique answer option identifier',
    example: '550e8400-e29b-71d4-a716-446655440000',
  })
  optionId!: string;

  @ApiProperty({ description: 'Display order (1-based)', example: 1 })
  position!: number;

  @ApiProperty({ description: 'Answer text', example: 'console.log' })
  value!: string;

  @ApiProperty({ description: 'Whether this is the correct answer', example: true })
  isCorrect!: boolean;

  @ApiPropertyOptional({
    description: 'Optional explanation for why this answer option is correct or incorrect',
    type: String,
    nullable: true,
    example: 'console.log writes messages to the standard output console.',
  })
  explanation!: string | null;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2026-07-13 09:11:05.026+00',
  })
  createdAt!: string;
}
