/**
 * Admin Ranking Request DTOs
 */

import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { RankingPeriodEnum } from './leaderboard-query.dto';

export enum ResettableRankingPeriodEnum {
  DAILY = RankingPeriodEnum.DAILY,
  WEEKLY = RankingPeriodEnum.WEEKLY,
  MONTHLY = RankingPeriodEnum.MONTHLY,
}

export class RecalculateQueryDto {
  @IsOptional()
  @IsEnum(RankingPeriodEnum)
  @ApiPropertyOptional({
    enum: RankingPeriodEnum,
    description: 'Limit recalculation to a specific period',
  })
  period?: RankingPeriodEnum;
}

export class PeriodResetQueryDto {
  @IsOptional()
  @IsEnum(ResettableRankingPeriodEnum)
  @ApiPropertyOptional({
    enum: ResettableRankingPeriodEnum,
    description:
      'Reset a specific competition period immediately (daily, weekly, monthly). ' +
      'All-time rankings cannot be reset. Omit to run only due UTC scheduled resets.',
  })
  period?: ResettableRankingPeriodEnum;
}
