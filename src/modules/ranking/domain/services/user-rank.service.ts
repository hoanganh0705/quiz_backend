import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import {
  RANKING_REPOSITORY_PORT,
  type RankingRepositoryPort,
} from '../ports/ranking-repository.port';
import {
  RankingPeriod,
  calculatePercentile,
  getPercentileLabel,
  getXpField,
  enumToPeriod,
} from '../types/ranking.types';
import { LeaderboardPeriodEnum, RankingPeriodEnum } from '../../dto/request/leaderboard-query.dto';
import type {
  UserRankResponseDto,
  GlobalRankingDto,
  PeakRankDto,
  PeakRanksResponseDto,
  UserBadgesDto,
  UserRankSummaryDto,
} from '../../dto';
import { PeriodResetService } from './period-reset.service';
import { CACHE_PROVIDER, type CacheProvider } from '@/common/ports/cache.provider';

const USER_RANK_CACHE_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class UserRankService {
  constructor(
    @Inject(RANKING_REPOSITORY_PORT)
    private readonly rankingRepository: RankingRepositoryPort,
    private readonly periodResetService: PeriodResetService,
    @Inject(CACHE_PROVIDER)
    private readonly cache: CacheProvider,
    @InjectPinoLogger(UserRankService.name)
    private readonly logger: PinoLogger,
  ) {}

  /**
   * Get complete user rank information.
   */
  async getUserRank(userId: string): Promise<UserRankResponseDto> {
    this.logger.debug({
      event: 'get_user_rank',
      userId,
    });

    const ranking = await this.rankingRepository.getUserRanking(userId);

    if (!ranking) {
      return this.buildEmptyRankResponse();
    }

    const global = await this.buildGlobalRanking(ranking);
    const peakRanks = this.getPeakRankInfo(ranking);
    const badges = this.getBasicBadges(ranking, global);

    return {
      global,
      peakRanks,
      lastActivityAt: ranking.lastActivityAt,
      badges,
    };
  }

  async getMyPeakRanks(userId: string): Promise<PeakRanksResponseDto> {
    this.logger.debug({
      event: 'get_my_peak_ranks_from_service',
      userId,
    });

    const peakRanks = await this.rankingRepository.getPeakRanks(userId);

    return {
      daily: this.toPeakRankDto(peakRanks.daily.rank, peakRanks.daily.achievedAt),
      weekly: this.toPeakRankDto(peakRanks.weekly.rank, peakRanks.weekly.achievedAt),
      monthly: this.toPeakRankDto(peakRanks.monthly.rank, peakRanks.monthly.achievedAt),
      allTime: this.toPeakRankDto(peakRanks.allTime.rank, peakRanks.allTime.achievedAt),
    };
  }

  /**
   * Get user rank for a specific period.
   */
  async getUserRankForPeriod(
    userId: string,
    periodEnum: RankingPeriodEnum | LeaderboardPeriodEnum,
  ): Promise<UserRankSummaryDto | undefined> {
    const period = enumToPeriod(periodEnum);
    const cacheKey = `user-rank:${userId}:${period}`;
    return this.cache.getOrSet<UserRankSummaryDto | undefined>(
      cacheKey,
      USER_RANK_CACHE_TTL_MS,
      async () => this.computeUserRankForPeriod(userId, period),
    );
  }

  private async computeUserRankForPeriod(
    userId: string,
    period: RankingPeriod,
  ): Promise<UserRankSummaryDto | undefined> {
    const ranking = await this.rankingRepository.getUserRanking(userId);
    if (!ranking) return undefined;

    const xpField = getXpField(period);
    const xp = ranking[xpField];

    if (xp === 0) return undefined;

    const rank = await this.rankingRepository.getUserRank(userId, period);
    if (rank === null) return undefined;

    const [totalParticipants, nextRankXp, trendInfo] = await Promise.all([
      this.rankingRepository.getTotalParticipants(period),
      this.rankingRepository.getNextRankXp(period, rank),
      this.computeTrendForPeriod(userId, period, rank),
    ]);
    const percentile = calculatePercentile(rank, totalParticipants);
    const xpToNextRank = nextRankXp !== null ? nextRankXp - xp : null;

    return {
      rank,
      denseRank: rank,
      percentile,
      percentileLabel: getPercentileLabel(percentile),
      xp,
      xpToNextRank,
      nextRankXp,
      trend: trendInfo.trend,
      trendAmount: trendInfo.trendAmount,
      period: this.toPeriodValue(period),
      resetInSeconds: this.computeResetInSeconds(period),
    };
  }

  /**
   * Build global ranking for all periods.
   */
  private async buildGlobalRanking(
    ranking: NonNullable<Awaited<ReturnType<RankingRepositoryPort['getUserRanking']>>>,
  ): Promise<GlobalRankingDto> {
    const [weekly, monthly, allTime] = await Promise.all([
      this.getRankInfoForPeriod(ranking, RankingPeriod.WEEKLY),
      this.getRankInfoForPeriod(ranking, RankingPeriod.MONTHLY),
      this.getRankInfoForPeriod(ranking, RankingPeriod.ALL_TIME),
    ]);

    return { weekly, monthly, allTime };
  }

  /**
   * Get rank info for a specific period.
   */
  private async getRankInfoForPeriod(
    ranking: NonNullable<Awaited<ReturnType<RankingRepositoryPort['getUserRanking']>>>,
    period: RankingPeriod,
  ): Promise<GlobalRankingDto['weekly']> {
    const xpField = getXpField(period);
    const xp = ranking[xpField];

    if (xp === 0) return null;

    const rank = await this.rankingRepository.getUserRank(ranking.userId, period);
    if (rank === null) return null;

    const [totalParticipants, nextRankXp, trendInfo] = await Promise.all([
      this.rankingRepository.getTotalParticipants(period),
      this.rankingRepository.getNextRankXp(period, rank),
      this.computeTrendForPeriod(ranking.userId, period, rank),
    ]);
    const percentile = calculatePercentile(rank, totalParticipants);
    const xpToNextRank = nextRankXp !== null ? nextRankXp - xp : null;

    return {
      rank,
      denseRank: rank,
      percentile,
      percentileLabel: getPercentileLabel(percentile),
      xp,
      xpToNextRank,
      nextRankXp,
      trend: trendInfo.trend,
      trendAmount: trendInfo.trendAmount,
    };
  }

  private async computeTrendForPeriod(
    userId: string,
    period: RankingPeriod,
    currentRank: number,
  ): Promise<{ trend: 'up' | 'down' | 'same' | 'new'; trendAmount: number | null }> {
    if (typeof this.rankingRepository.getLatestRankSnapshots !== 'function') {
      return { trend: 'same', trendAmount: null };
    }

    const snapshots = await this.rankingRepository.getLatestRankSnapshots({ userId, period });
    const previousRank = snapshots.previous?.rank ?? null;

    if (previousRank === null) {
      return { trend: 'new', trendAmount: null };
    }

    const delta = previousRank - currentRank;
    if (delta > 0) {
      return { trend: 'up', trendAmount: delta };
    }
    if (delta < 0) {
      return { trend: 'down', trendAmount: Math.abs(delta) };
    }
    return { trend: 'same', trendAmount: 0 };
  }

  /**
   * Get peak rank info (inlined from peak-rank service).
   *
   * Aligned with the `/leaderboard/me/peak-ranks` response shape so the two
   * surfaces expose the same data structure (rank + achievedAt). Daily is
   * included here because `user_ranking` tracks `peak_daily_rank` and
   * `peak_daily_rank_achieved_at` even though daily leaderboards are not
   * publicly queryable yet.
   */
  private getPeakRankInfo(ranking: {
    allTimeXp: number;
    peakDailyRank: number | null;
    peakDailyRankAchievedAt: string | null;
    peakWeeklyRank: number | null;
    peakWeeklyRankAchievedAt: string | null;
    peakMonthlyRank: number | null;
    peakMonthlyRankAchievedAt: string | null;
    peakAllTimeRank: number | null;
    peakAllTimeRankAchievedAt: string | null;
  }): PeakRanksResponseDto {
    if (ranking.allTimeXp <= 0) {
      return {
        daily: null,
        weekly: null,
        monthly: null,
        allTime: null,
      };
    }

    return {
      daily: this.toPeakRankDto(ranking.peakDailyRank, ranking.peakDailyRankAchievedAt),
      weekly: this.toPeakRankDto(ranking.peakWeeklyRank, ranking.peakWeeklyRankAchievedAt),
      monthly: this.toPeakRankDto(ranking.peakMonthlyRank, ranking.peakMonthlyRankAchievedAt),
      allTime: this.toPeakRankDto(ranking.peakAllTimeRank, ranking.peakAllTimeRankAchievedAt),
    };
  }

  private toPeakRankDto(rank: number | null, achievedAt: string | null): PeakRankDto | null {
    if (rank === null) {
      return null;
    }

    return {
      rank,
      achievedAt,
    };
  }

  /**
   * Get basic badges (simplified).
   * Full badge logic should be via ACHIEVEMENT_PORT.
   */
  private getBasicBadges(
    ranking: {
      lastActivityAt: string | null;
      allTimeXp: number;
    },
    global: GlobalRankingDto,
  ): UserBadgesDto {
    const now = new Date();
    const lastActivity = ranking.lastActivityAt ? new Date(ranking.lastActivityAt) : null;

    // A player with 0 all-time XP has not placed on any leaderboard yet.
    const isActive =
      ranking.allTimeXp > 0 &&
      lastActivity !== null &&
      now.getTime() - lastActivity.getTime() < 7 * 24 * 60 * 60 * 1000;

    const positions = [global.weekly, global.monthly, global.allTime];
    const isRisingStar =
      ranking.allTimeXp > 0 &&
      positions.some(
        (pos) =>
          pos !== null &&
          pos.trend === 'up' &&
          typeof pos.trendAmount === 'number' &&
          pos.trendAmount >= 3,
      );

    return {
      isNew: ranking.allTimeXp <= 0,
      isRisingStar,
      isActive,
    };
  }

  /**
   * Build empty rank response.
   */
  private buildEmptyRankResponse(): UserRankResponseDto {
    return {
      global: {
        weekly: null,
        monthly: null,
        allTime: null,
      },
      peakRanks: {
        daily: null,
        weekly: null,
        monthly: null,
        allTime: null,
      },
      lastActivityAt: null,
      badges: {
        isNew: true,
        isRisingStar: false,
        isActive: false,
      },
    };
  }

  /**
   * Map a domain `RankingPeriod` to the public wire value advertised by
   * `UserRankSummaryDto.period`. Mirrors the same labels used by
   * `LeaderboardResponseDto.period.type` and `PeriodInfoDto.type`.
   */
  private toPeriodValue(period: RankingPeriod): UserRankSummaryDto['period'] {
    switch (period) {
      case RankingPeriod.WEEKLY:
        return 'weekly';
      case RankingPeriod.MONTHLY:
        return 'monthly';
      case RankingPeriod.ALL_TIME:
        return 'all_time';
      case RankingPeriod.DAILY:
      default:
        return 'all_time';
    }
  }

  /**
   * Seconds until the next period reset for the supplied period.
   * Returns 0 for `all_time` because there is no reset schedule.
   */
  private computeResetInSeconds(period: RankingPeriod): number {
    if (period === RankingPeriod.ALL_TIME) {
      return 0;
    }

    const now = new Date();
    const nextReset = this.periodResetService.getNextResetTime(period, now);

    return Math.max(0, Math.floor((nextReset.getTime() - now.getTime()) / 1000));
  }
}
