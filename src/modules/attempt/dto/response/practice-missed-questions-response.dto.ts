import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PracticeMissedOptionDto {
  @ApiProperty({ format: 'uuid' })
  optionId!: string;

  @ApiProperty({ example: 1 })
  position!: number;

  @ApiProperty({ example: 'O(log n)' })
  value!: string;
}

export class PracticeMissedQuestionDto {
  @ApiProperty({ format: 'uuid' })
  questionId!: string;

  @ApiProperty({ example: 3 })
  position!: number;

  @ApiProperty({ example: 'What is the worst-case time complexity of binary search?' })
  questionText!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  imageUrl!: string | null;

  @ApiPropertyOptional({
    description: 'The option the user originally picked in the attempt (null if skipped)',
    type: String,
    format: 'uuid',
    nullable: true,
  })
  previousSelectedOptionId!: string | null;

  @ApiProperty({ type: [PracticeMissedOptionDto] })
  options!: PracticeMissedOptionDto[];
}

export class PracticeMissedQuestionsResponseDto {
  @ApiProperty({ format: 'uuid' })
  attemptId!: string;

  @ApiProperty({ format: 'uuid' })
  quizId!: string;

  @ApiProperty({ example: 'Advanced Algorithms' })
  quizTitle!: string;

  @ApiProperty({ example: 10 })
  totalQuestions!: number;

  @ApiProperty({ example: 3 })
  totalMissedCount!: number;

  @ApiProperty({
    description: 'Practice drills never award XP or alter leaderboards/streaks',
    example: 0,
  })
  awardXp!: 0;

  @ApiProperty({ type: [PracticeMissedQuestionDto] })
  questions!: PracticeMissedQuestionDto[];
}

export class PracticeMissedOptionExplanationDto {
  @ApiProperty({ format: 'uuid' })
  optionId!: string;

  @ApiProperty({ example: true })
  isCorrect!: boolean;

  @ApiPropertyOptional({ type: String, nullable: true })
  explanation!: string | null;
}

export class CheckMissedQuestionResponseDto {
  @ApiProperty({ format: 'uuid' })
  attemptId!: string;

  @ApiProperty({ format: 'uuid' })
  questionId!: string;

  @ApiProperty({ format: 'uuid' })
  selectedOptionId!: string;

  @ApiProperty({ example: true })
  isCorrect!: boolean;

  @ApiPropertyOptional({ type: String, format: 'uuid', nullable: true })
  correctOptionId!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  questionExplanation!: string | null;

  @ApiProperty({ type: [PracticeMissedOptionExplanationDto] })
  optionExplanations!: PracticeMissedOptionExplanationDto[];
}
