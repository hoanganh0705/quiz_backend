import { ApiProperty } from '@nestjs/swagger';

export class DeleteQuizQuestionResponseDto {
  @ApiProperty({ description: 'Identifier of the deleted question' })
  questionId!: string;

  @ApiProperty({ description: 'Whether the question was deleted', example: true })
  deleted!: boolean;

  @ApiProperty({
    description: 'Deletion confirmation message',
    example: 'Question deleted successfully',
  })
  message!: string;
}
