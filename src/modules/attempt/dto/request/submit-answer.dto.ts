import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class SubmitAnswerDto {
  @ApiProperty({
    description: 'UUID of the question being answered',
    type: String,
    format: 'uuid',
    example: '550e8400-e29b-71d4-a716-446655440001',
  })
  @IsUUID('7')
  questionId!: string;

  @ApiPropertyOptional({
    description: 'UUID of the selected answer option. Omit or send `null` to skip this question.',
    type: String,
    format: 'uuid',
    nullable: true,
    example: '550e8400-e29b-71d4-a716-446655440010',
  })
  @IsOptional()
  @IsUUID('7')
  selectedOptionId?: string | null;

  @ApiPropertyOptional({
    description: 'Time taken to answer in milliseconds',
    type: Number,
    nullable: true,
    example: 15000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  timeTakenMs?: number | null;
}
