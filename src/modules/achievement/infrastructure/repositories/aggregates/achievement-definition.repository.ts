import { Inject, Injectable } from '@nestjs/common';

import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { badgeRules, badges, userBadges } from '@/core/database/schema';

import {
  computeRarityString,
  RARITY_THRESHOLDS,
} from '../../../domain/constants/achievement.constants';

import { mapBadgeRow, mapBadgeRuleRow } from '../achievement-row.mapper';

import type { SQL } from 'drizzle-orm';
import type { DrizzleDB } from '@/core/database/database.module';
import type { badgeCategory, badgeRuleType } from '@/core/database/schema';
import type {
  BadgeCatalogRow,
  BadgeDefinitionRow,
  BadgeDetailsRow,
  BadgeEarnConditionRow,
  BadgeRuleRow,
} from '../achievement.repository';

const METRIC_LABELS: Readonly<Record<string, { verb: string; noun: string }>> = {
  quizzes_completed: { verb: 'Complete', noun: 'quizzes' },
  attempts_completed: { verb: 'Complete', noun: 'quiz attempts' },
  perfect_scores: { verb: 'Achieve', noun: '100% scores' },
  streak_days: { verb: 'Maintain a streak of', noun: 'days' },
  daily_challenge_streak: { verb: 'Complete Daily Challenges for', noun: 'consecutive days' },
  xp_total: { verb: 'Earn', noun: 'total XP' },
  tournaments_won: { verb: 'Win', noun: 'tournaments' },
  followers: { verb: 'Reach', noun: 'followers' },
  friends: { verb: 'Connect with', noun: 'friends' },
};

function describeBadgeRule(ruleType: string, rawConfig: unknown): BadgeEarnConditionRow {
  const cfg =
    rawConfig && typeof rawConfig === 'object' ? (rawConfig as Record<string, unknown>) : {};
  const metric = typeof cfg.metric === 'string' ? cfg.metric : null;
  const thresholdRaw = cfg.threshold ?? cfg.count;
  const threshold =
    typeof thresholdRaw === 'number' && Number.isFinite(thresholdRaw) ? thresholdRaw : null;
  const operator = typeof cfg.operator === 'string' ? cfg.operator : '>=';
  const period = typeof cfg.period === 'string' ? cfg.period : null;

  if (metric === 'period_rank' && threshold !== null) {
    const scope = period ? `${period} ` : '';
    return {
      ruleType,
      metric,
      threshold,
      description: `Finish in the top ${threshold} on the ${scope}leaderboard`,
    };
  }

  if (metric && threshold !== null) {
    const label = METRIC_LABELS[metric];
    if (label) {
      const prefix = operator === '<=' ? 'At most' : '';
      const countText = prefix ? `${prefix} ${threshold}` : `${threshold.toLocaleString()}`;
      return {
        ruleType,
        metric,
        threshold,
        description: `${label.verb} ${countText} ${label.noun}`,
      };
    }
    return {
      ruleType,
      metric,
      threshold,
      description: `Reach ${metric.replaceAll('_', ' ')} ${operator} ${threshold}`,
    };
  }

  return {
    ruleType,
    metric,
    threshold,
    description: `Satisfy the ${ruleType.replaceAll('_', ' ')} milestone`,
  };
}
@Injectable()
export class AchievementDefinitionRepository {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: DrizzleDB,
  ) {}

  async getBadgeCatalog(params?: {
    limit?: number;
    offset?: number;
    category?: string;
  }): Promise<{ data: BadgeCatalogRow[]; total: number }> {
    const conditions: SQL[] = [
      eq(badges.isActive, true),
      eq(badges.isHidden, false),
      this.badgeValiditySql(),
    ];
    if (params?.category) {
      conditions.push(
        eq(badges.category, params.category as (typeof badgeCategory.enumValues)[number]),
      );
    }
    const whereClause = and(...conditions);

    const rarityRank = sql<number>`CASE
      WHEN COUNT(${userBadges.userBadgeId}) >= ${RARITY_THRESHOLDS.COMMON} THEN 5
      WHEN COUNT(${userBadges.userBadgeId}) >= ${RARITY_THRESHOLDS.UNCOMMON} THEN 4
      WHEN COUNT(${userBadges.userBadgeId}) >= ${RARITY_THRESHOLDS.RARE} THEN 3
      WHEN COUNT(${userBadges.userBadgeId}) >= ${RARITY_THRESHOLDS.EPIC} THEN 2
      ELSE 1
    END`;

    const baseQuery = this.db
      .select({
        badgeId: badges.badgeId,
        name: badges.name,
        description: badges.description,
        earnedCount: sql<number>`COUNT(${userBadges.userBadgeId})::int`,
        rarityRank,
      })
      .from(badges)
      .leftJoin(
        userBadges,
        and(eq(userBadges.badgeId, badges.badgeId), sql`${userBadges.revokedAt} IS NULL`),
      )
      .where(whereClause)
      .groupBy(badges.badgeId, badges.name, badges.description)
      .orderBy(desc(rarityRank), asc(badges.name));

    const [results, countResult] = await Promise.all([
      baseQuery
        .limit(params?.limit ?? 20)
        .offset(params?.offset ?? 0)
        .execute(),
      this.db.select({ count: count() }).from(badges).where(whereClause).execute(),
    ]);

    return {
      data: results.map((row) => ({
        badgeId: row.badgeId,
        name: row.name,
        description: row.description,
        rarity: computeRarityString(row.earnedCount),
        earnedCount: row.earnedCount,
      })),
      total: countResult[0]?.count ?? 0,
    };
  }

  async getBadgeDetailsById(badgeId: string): Promise<BadgeDetailsRow | null> {
    const [results, ruleRows] = await Promise.all([
      this.db
        .select({
          badgeId: badges.badgeId,
          name: badges.name,
          description: badges.description,
          evaluationMode: badges.evaluationMode,
          earnedCount: sql<number>`COUNT(${userBadges.userBadgeId})::int`,
        })
        .from(badges)
        .leftJoin(
          userBadges,
          and(eq(userBadges.badgeId, badges.badgeId), sql`${userBadges.revokedAt} IS NULL`),
        )
        .where(eq(badges.badgeId, badgeId))
        .groupBy(badges.badgeId, badges.name, badges.description, badges.evaluationMode)
        .limit(1),
      this.db
        .select({
          ruleType: badgeRules.ruleType,
          config: badgeRules.config,
        })
        .from(badgeRules)
        .where(and(eq(badgeRules.badgeId, badgeId), eq(badgeRules.isActive, true)))
        .orderBy(desc(badgeRules.priority)),
    ]);

    const row = results[0];
    if (!row) {
      return null;
    }

    return {
      badgeId: row.badgeId,
      name: row.name,
      description: row.description,
      rarity: computeRarityString(row.earnedCount),
      earnedCount: row.earnedCount,
      evaluationMode: row.evaluationMode,
      earnConditions: ruleRows.map((rule) => describeBadgeRule(rule.ruleType, rule.config)),
    };
  }

  async getBadgeById(badgeId: string): Promise<BadgeDefinitionRow | null> {
    const results = await this.db.select().from(badges).where(eq(badges.badgeId, badgeId)).limit(1);

    if (results.length === 0) return null;
    return mapBadgeRow(results[0]);
  }

  async getBadgeBySlug(slug: string): Promise<BadgeDefinitionRow | null> {
    const results = await this.db.select().from(badges).where(eq(badges.slug, slug)).limit(1);

    if (results.length === 0) return null;
    return mapBadgeRow(results[0]);
  }

  async getBadgesByIds(badgeIds: string[]): Promise<BadgeDefinitionRow[]> {
    if (badgeIds.length === 0) return [];

    const results = await this.db.select().from(badges).where(inArray(badges.badgeId, badgeIds));

    return results.map(mapBadgeRow);
  }

  async getAllActiveBadges(opts: { includeHidden?: boolean } = {}): Promise<BadgeDefinitionRow[]> {
    const conditions = [eq(badges.isActive, true), this.badgeValiditySql()];
    if (!opts.includeHidden) {
      conditions.push(eq(badges.isHidden, false));
    }
    const results = await this.db
      .select()
      .from(badges)
      .where(and(...conditions));

    return results.map(mapBadgeRow);
  }

  async getBadgeRules(badgeId: string): Promise<BadgeRuleRow[]> {
    const results = await this.db
      .select()
      .from(badgeRules)
      .where(and(eq(badgeRules.badgeId, badgeId), eq(badgeRules.isActive, true)))
      .orderBy(desc(badgeRules.priority));

    return results.map(mapBadgeRuleRow);
  }

  async getAllActiveRules(): Promise<BadgeRuleRow[]> {
    const results = await this.db
      .select()
      .from(badgeRules)
      .innerJoin(badges, eq(badgeRules.badgeId, badges.badgeId))
      .where(and(eq(badgeRules.isActive, true), eq(badges.isActive, true)))
      .orderBy(desc(badgeRules.priority));

    return results.map((row) => mapBadgeRuleRow(row.badge_rules));
  }

  async getRulesByType(
    ruleType: (typeof badgeRuleType.enumValues)[number],
  ): Promise<BadgeRuleRow[]> {
    const results = await this.db
      .select()
      .from(badgeRules)
      .innerJoin(badges, eq(badgeRules.badgeId, badges.badgeId))
      .where(
        and(
          eq(badgeRules.ruleType, ruleType),
          eq(badgeRules.isActive, true),
          eq(badges.isActive, true),
        ),
      )
      .orderBy(desc(badgeRules.priority));

    return results.map((row) => mapBadgeRuleRow(row.badge_rules));
  }

  async getBadgesByCategory(
    category: (typeof badgeCategory.enumValues)[number],
  ): Promise<BadgeDefinitionRow[]> {
    const results = await this.db
      .select()
      .from(badges)
      .where(
        and(eq(badges.category, category), eq(badges.isActive, true), this.badgeValiditySql()),
      );

    return results.map(mapBadgeRow);
  }

  isBadgeValid(badge: {
    validFrom: Date | string | null;
    validUntil: Date | string | null;
  }): boolean {
    const now = new Date();
    const validFrom =
      typeof badge.validFrom === 'string' ? new Date(badge.validFrom) : badge.validFrom;
    const validUntil =
      typeof badge.validUntil === 'string' ? new Date(badge.validUntil) : badge.validUntil;
    if (validFrom && now < validFrom) return false;
    if (validUntil && now > validUntil) return false;
    return true;
  }

  /**
   * SQL predicate equivalent of `isBadgeValid`: a badge is currently
   * valid when both `validFrom` and `validUntil` are either NULL or
   * straddle the current database time. The check is performed in
   * SQL so the caller doesn't have to post-filter the result set
   * in application code.
   */
  private badgeValiditySql(): SQL {
    return sql`(${badges.validFrom} IS NULL OR ${badges.validFrom} <= NOW())
      AND (${badges.validUntil} IS NULL OR ${badges.validUntil} > NOW())`;
  }
}
