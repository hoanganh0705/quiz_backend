import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BadgeEarnConditionDto {
  @ApiProperty({ description: 'Rule evaluation type', example: 'threshold' })
  ruleType!: string;

  @ApiPropertyOptional({
    description: 'Metric evaluated by this rule, if metric-based',
    type: 'string',
    nullable: true,
    example: 'quizzes_completed',
  })
  metric!: string | null;

  @ApiPropertyOptional({
    description: 'Numeric threshold target, if applicable',
    type: 'number',
    nullable: true,
    example: 10,
  })
  threshold!: number | null;

  @ApiProperty({
    description: 'Human-readable earn condition summary',
    example: 'Complete 10 quizzes',
  })
  description!: string;
}

export class BadgeDetailsResponseDto {
  @ApiProperty({ description: 'Badge identifier', example: 'top_10' })
  id!: string;

  @ApiProperty({ description: 'Badge display name', example: 'Top 10' })
  name!: string;

  @ApiProperty({
    description: 'Badge description',
    type: 'string',
    nullable: true,
    example: 'Reach Top 10 ranking',
  })
  description!: string | null;

  @ApiProperty({ description: 'Badge rarity', example: 'epic' })
  rarity!: string;

  @ApiProperty({ description: 'Total number of users who earned this badge', example: 1243 })
  earnedCount!: number;

  @ApiPropertyOptional({
    description: 'How the badge is evaluated: immediate, deferred (scheduled), or both',
    enum: ['immediate', 'deferred', 'both'],
    example: 'immediate',
  })
  evaluationMode?: string;

  @ApiPropertyOptional({
    description: 'Active earn conditions configured for this badge',
    type: [BadgeEarnConditionDto],
  })
  earnConditions?: BadgeEarnConditionDto[];
}
