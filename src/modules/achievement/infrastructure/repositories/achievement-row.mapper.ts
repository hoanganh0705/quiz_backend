import type { badgeRules, badges, userBadges } from '@/core/database/schema';
import type {
  BadgeDefinitionRow,
  BadgeRuleRow,
  UserBadgeRow,
} from '../../domain/ports/achievement-repository.port';

export function toDate(value: string | Date | null): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

export function mapBadgeRow(row: typeof badges.$inferSelect): BadgeDefinitionRow {
  return {
    badgeId: row.badgeId,
    slug: row.slug,
    type: row.type,
    category: row.category,
    name: row.name,
    description: row.description,
    iconUrl: row.iconUrl,
    isActive: row.isActive,
    isHidden: row.isHidden,
    version: row.version,
    validFrom: toDate(row.validFrom),
    validUntil: toDate(row.validUntil),
    evaluationMode: row.evaluationMode,
    createdAt: toDate(row.createdAt) ?? new Date(0),
    updatedAt: toDate(row.updatedAt) ?? new Date(0),
  };
}

export function mapBadgeRuleRow(row: typeof badgeRules.$inferSelect): BadgeRuleRow {
  return {
    ruleId: row.ruleId,
    badgeId: row.badgeId,
    ruleType: row.ruleType,
    priority: row.priority,
    config: row.config as Record<string, unknown>,
    isActive: row.isActive,
    createdAt: toDate(row.createdAt) ?? new Date(0),
  };
}

export function mapUserBadgeRow(row: typeof userBadges.$inferSelect): UserBadgeRow {
  return {
    userBadgeId: row.userBadgeId,
    userId: row.userId,
    badgeId: row.badgeId,
    earnedAt: toDate(row.earnedAt) ?? new Date(0),
    badgeVersion: row.badgeVersion,
    progress: row.progress as Record<string, unknown>,
    metadata: row.metadata as Record<string, unknown>,
    expiresAt: toDate(row.expiresAt),
    revokedAt: toDate(row.revokedAt),
    revocationReason: row.revocationReason,
  };
}
