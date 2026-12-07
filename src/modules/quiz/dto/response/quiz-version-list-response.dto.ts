import { ApiProperty } from '@nestjs/swagger';

import { QuizPaginationResponseDto } from './quiz-list-response.dto';
import { QuizVersionResponseDto } from './quiz-version-response.dto';

export { QuizPaginationResponseDto as QuizVersionPaginationResponseDto };

export class QuizVersionListResponseDto {
  @ApiProperty({ description: 'Quiz version items', type: () => [QuizVersionResponseDto] })
  items!: QuizVersionResponseDto[];

  @ApiProperty({ description: 'Pagination metadata', type: () => QuizPaginationResponseDto })
  pagination!: QuizPaginationResponseDto;
}
