import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { trimString, trimStringToNullIfBlank } from '@/common/utils/text.util';
import {
  CreateQuizAnswerOptionDto,
  QUIZ_QUESTION_TYPES,
  type QuizQuestionType,
} from './create-quiz-question.dto';

export class UpdateQuizQuestionDto {
  @ApiProperty({
    description: 'Updated question text',
    minLength: 1,
    maxLength: 2000,
    example: 'What does `console.log` do in JavaScript?',
  })
  @Transform(({ value }: { value: unknown }) => trimString(value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  questionText!: string;

  @ApiPropertyOptional({
    description: 'Optional overall explanation or rationale shown after completing the attempt',
    type: String,
    maxLength: 2000,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimStringToNullIfBlank(value))
  @IsString()
  @MaxLength(2000)
  explanation?: string | null;

  @ApiPropertyOptional({
    description: 'Optional image URL associated with the question',
    type: String,
    maxLength: 2048,
    format: 'uri',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => trimStringToNullIfBlank(value))
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  imageUrl?: string | null;

  @ApiPropertyOptional({
    description: 'Question interaction type',
    enum: QUIZ_QUESTION_TYPES,
    example: 'single_choice',
  })
  @IsOptional()
  @IsIn(QUIZ_QUESTION_TYPES)
  questionType?: QuizQuestionType;

  @ApiProperty({
    description: 'Complete ordered list of answer options (minimum 2, maximum 10)',
    type: [CreateQuizAnswerOptionDto],
    minItems: 2,
    maxItems: 10,
  })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => CreateQuizAnswerOptionDto)
  answerOptions!: CreateQuizAnswerOptionDto[];
}
