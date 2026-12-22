import { ApiProperty } from '@nestjs/swagger';

import { IsUUID } from 'class-validator';

export class CheckMissedQuestionDto {
  @ApiProperty({
    description: 'Identifier of the missed question to practice',
    format: 'uuid',
    example: '550e8400-e29b-71d4-a716-446655440010',
  })
  @IsUUID()
  questionId!: string;

  @ApiProperty({
    description: 'Identifier of the selected answer option',
    format: 'uuid',
    example: '550e8400-e29b-71d4-a716-446655440011',
  })
  @IsUUID()
  selectedOptionId!: string;
}
