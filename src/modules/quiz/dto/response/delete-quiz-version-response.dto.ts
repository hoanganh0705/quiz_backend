import { ApiProperty } from '@nestjs/swagger';

export class DeleteQuizVersionResponseDto {
  @ApiProperty({ description: 'Identifier of the deleted quiz version' })
  quizVersionId!: string;

  @ApiProperty({ description: 'Whether the draft version was deleted', example: true })
  deleted!: boolean;

  @ApiProperty({
    description: 'Deletion confirmation message',
    example: 'Quiz draft version deleted successfully',
  })
  message!: string;
}
