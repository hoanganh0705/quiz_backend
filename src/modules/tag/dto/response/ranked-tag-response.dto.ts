import { ApiProperty } from '@nestjs/swagger';

export class RankedTagResponseDto {
  @ApiProperty({ description: '1-based rank position' })
  rank!: number;

  @ApiProperty({ description: 'Tag identifier', format: 'uuid' })
  tagId!: string;

  @ApiProperty({ description: 'Tag name', example: 'JavaScript' })
  name!: string;

  @ApiProperty({ description: 'Kebab-case tag slug', example: 'javascript' })
  slug!: string;

  @ApiProperty({ description: 'Aggregated popularity or trending score (numeric string)' })
  totalScore!: string;

  @ApiProperty({ description: 'Total quiz attempts across linked active quizzes (numeric string)' })
  totalAttempts!: string;
}
