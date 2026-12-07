import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { BADGE_THRESHOLDS } from '../constants/achievement.constants';
import { BadgeSlug } from '../types/achievement.types';
import { ACHIEVEMENT_REPOSITORY_PORT } from '../../infrastructure/repositories/achievement.repository';

import { RuleEngineService } from './rule-engine.service';

import type { AchievementRepositoryPort } from '../../infrastructure/repositories/achievement.repository';
import type { RankAchievementParams } from '../types/achievement.types';

@Injectable()
export class RankAchievementService {
  constructor(
    @Inject(ACHIEVEMENT_REPOSITORY_PORT)
    private readonly achievementRepository: AchievementRepositoryPort,
    private readonly ruleEngineService: RuleEngineService,
    @InjectPinoLogger(RankAchievementService.name)
    private readonly logger: PinoLogger,
  ) {}

  async checkRankAchievements(params: RankAchievementParams): Promise<void> {
    const eligible = await this.getEligibleRankBadges({
      userId: params.userId,
      currentRank: params.currentRank,
      previousRank: params.previousRank,
    });

    for (const slug of eligible) {
      await this.awardRankBadge(params.userId, slug, {
        period: params.period,
        rank: params.currentRank,
      });
    }

    if (eligible.length > 0) {
      this.logger.info({
        event: 'rank_achievements_awarded',
        userId: params.userId,
        badges: eligible,
        currentRank: params.currentRank,
      });
    }
  }

  private async getEligibleRankBadges(params: {
    userId: string;
    currentRank: number;
    previousRank: number | null;
  }): Promise<string[]> {
    const eligible: string[] = [];

    if (params.currentRank === BADGE_THRESHOLDS.RANK.RANK_1) {
      if (!(await this.ruleEngineService.hasBadge(params.userId, BadgeSlug.RANK_1))) {
        eligible.push(BadgeSlug.RANK_1);
      }
    }

    if (params.currentRank <= BADGE_THRESHOLDS.RANK.TOP_10) {
      if (!(await this.ruleEngineService.hasBadge(params.userId, BadgeSlug.TOP_10))) {
        eligible.push(BadgeSlug.TOP_10);
      }
    }

    if (params.currentRank <= BADGE_THRESHOLDS.RANK.TOP_100) {
      if (!(await this.ruleEngineService.hasBadge(params.userId, BadgeSlug.TOP_100))) {
        eligible.push(BadgeSlug.TOP_100);
      }
    }

    return eligible;
  }

  private async awardRankBadge(
    userId: string,
    badgeSlug: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    const badge = await this.achievementRepository.getBadgeBySlug(badgeSlug);
    if (!badge) return;

    await this.achievementRepository.awardBadge({
      userId,
      badgeId: badge.badgeId,
      badgeVersion: badge.version,
      earnedAt: new Date(),
      metadata,
    });

    this.logger.info({
      event: 'badge_awarded',
      userId,
      badgeSlug,
      metadata,
    });
  }
}
