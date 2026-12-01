import { ApiProperty } from '@nestjs/swagger';

export class AdminDashboardStatsDto {
  @ApiProperty({ description: 'Total non-deleted registered users.', example: 1420 })
  readonly totalUsers!: number;

  @ApiProperty({ description: 'New users registered within the last 7 days.', example: 48 })
  readonly newUsersLast7Days!: number;

  @ApiProperty({ description: 'Total active (non-deleted) quizzes.', example: 315 })
  readonly totalQuizzes!: number;

  @ApiProperty({ description: 'Published quizzes available to players.', example: 280 })
  readonly publishedQuizzes!: number;

  @ApiProperty({ description: 'Total quiz attempts recorded across the platform.', example: 9840 })
  readonly totalAttempts!: number;

  @ApiProperty({ description: 'Completed quiz attempts across the platform.', example: 8420 })
  readonly completedAttempts!: number;

  @ApiProperty({
    description: 'Mean score percentage across completed quiz attempts.',
    example: 76.4,
  })
  readonly averageScore!: number;

  @ApiProperty({
    description: 'Tournaments currently upcoming, open for registration, or ongoing.',
    example: 4,
  })
  readonly openTournaments!: number;

  @ApiProperty({ description: 'Audit events recorded in the last 24 hours.', example: 67 })
  readonly auditEventsLast24Hours!: number;

  @ApiProperty({
    description: 'ISO 8601 timestamp when these stats were computed.',
    format: 'date-time',
  })
  readonly generatedAt!: string;
}
