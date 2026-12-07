import { Inject, Injectable } from '@nestjs/common';

import { ACHIEVEMENT_REPOSITORY_PORT } from '../domain/ports/achievement-repository.port';

import type {
  AchievementRepositoryPort,
  BadgeDefinitionRow,
  UserBadgeRow,
} from '../domain/ports/achievement-repository.port';

export interface AchievementHistoryEntry {
  userBadgeId: string;
  userId: string;
  badgeId: string;
  badgeSlug: string;
  badgeName: string;
  badgeType: string;
  badgeCategory: string;
  earnedAt: Date;
  badgeVersion: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  revocationReason: string | null;
  metadata: Record<string, unknown>;
  isActive: boolean;
}

export interface HistoryQueryOptions {
  includeRevoked?: boolean;
  startDate?: Date;
  endDate?: Date;
  category?: string;
  limit?: number;
  offset?: number;
}

export interface HistoryQueryResult {
  entries: AchievementHistoryEntry[];
  total: number;
}

@Injectable()
export class AchievementHistoryService {
  constructor(
    @Inject(ACHIEVEMENT_REPOSITORY_PORT)
    private readonly achievementRepository: AchievementRepositoryPort,
  ) {}

  async getUserHistory(
    userId: string,
    options: Partial<HistoryQueryOptions> = {},
  ): Promise<HistoryQueryResult> {
    const { data: userBadges, total } = await this.achievementRepository.getUserBadgesWithDetails(
      userId,
      {
        limit: options.limit,
        offset: options.offset,
        includeRevoked: options.includeRevoked ?? false,
      },
    );

    const now = new Date();
    const filteredEntries = userBadges
      .filter((ub) => {
        if (!options.includeRevoked && ub.revokedAt) {
          return false;
        }
        if (options.category && ub.badge.category !== options.category) {
          return false;
        }
        if (options.startDate && ub.earnedAt < options.startDate) {
          return false;
        }
        if (options.endDate && ub.earnedAt > options.endDate) {
          return false;
        }
        return true;
      })
      .map((ub) => this.toHistoryEntry(ub, now));

    return {
      entries: filteredEntries,
      total,
    };
  }

  private toHistoryEntry(
    row: UserBadgeRow & { badge: BadgeDefinitionRow },
    now: Date,
  ): AchievementHistoryEntry {
    return {
      userBadgeId: row.userBadgeId,
      userId: row.userId,
      badgeId: row.badgeId,
      badgeSlug: row.badge.slug,
      badgeName: row.badge.name,
      badgeType: row.badge.type,
      badgeCategory: row.badge.category,
      earnedAt: row.earnedAt,
      badgeVersion: row.badgeVersion,
      expiresAt: row.expiresAt,
      revokedAt: row.revokedAt,
      revocationReason: row.revocationReason,
      metadata: row.metadata,
      isActive: !row.revokedAt && (!row.expiresAt || row.expiresAt > now),
    };
  }
}
