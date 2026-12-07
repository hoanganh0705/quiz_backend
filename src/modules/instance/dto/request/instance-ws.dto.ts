import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

const MAX_INT32 = 2_147_483_647;

export class InstanceIdWsDto {
  @IsUUID('7')
  instanceId!: string;
}

export class AnswerSubmittedWsDto {
  @IsUUID('7')
  instanceId!: string;

  @IsUUID('7')
  questionId!: string;

  @IsOptional()
  @IsUUID('7')
  selectedOptionId: string | null = null;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_INT32)
  timeTakenMs!: number;
}

export class QuestionRevealedWsDto {
  @IsUUID('7')
  instanceId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  questionNumber!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  totalQuestions!: number;
}

export class PlayerFinishedWsDto {
  @IsUUID('7')
  instanceId!: string;

  @IsOptional()
  @IsUUID('7')
  attemptId?: string | null;
}
