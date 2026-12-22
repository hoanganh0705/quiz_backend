import { ApiProperty } from '@nestjs/swagger';

import { UserSummaryResponseDto } from './user-summary.dto';
import { UserAnalyticsResponseDto } from './user-analytics.dto';
import { TimeSeriesDto } from './time-series.dto';
import { UserActivityItemDto } from './user-activity.dto';

export class UserProfileBundleResponseDto {
  @ApiProperty({
    description: 'User summary (identity + level + counts)',
    type: () => UserSummaryResponseDto,
  })
  summary!: UserSummaryResponseDto;

  @ApiProperty({
    description: 'User analytics (XP, streaks, completion stats)',
    type: () => UserAnalyticsResponseDto,
  })
  analytics!: UserAnalyticsResponseDto;

  @ApiProperty({
    description: 'XP time-series (last 30 days, daily)',
    type: () => TimeSeriesDto,
  })
  xpHistory!: TimeSeriesDto;

  @ApiProperty({
    description: 'Recent activity events (newest first)',
    type: () => [UserActivityItemDto],
  })
  recentActivity!: UserActivityItemDto[];
}
