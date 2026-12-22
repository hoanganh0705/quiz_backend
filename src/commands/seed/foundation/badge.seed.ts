import { sql } from 'drizzle-orm';
import {
  assertUniqueBy,
  normalizeSlug,
  recorder,
  type RawBadgeSeed,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { badges, badgeRules } from '@/core/database/schema';

const BADGE_SEEDS: readonly RawBadgeSeed[] = [
  // Quiz completion badges
  {
    slug: 'first-quiz',
    category: 'quiz',
    type: 'bronze',
    name: 'First Steps',
    description: 'Complete your first quiz.',
    iconUrl:
      'https://images.unsplash.com/photo-1507842217343-583bb7270b66?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000001',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_completed', threshold: 1, operator: '>=' },
      },
    ],
  },
  {
    slug: 'five-quizzes',
    category: 'quiz',
    type: 'bronze',
    name: 'Getting Started',
    description: 'Complete 5 quizzes.',
    iconUrl:
      'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000002',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_completed', threshold: 5, operator: '>=' },
      },
    ],
  },
  {
    slug: 'ten-quizzes',
    category: 'quiz',
    type: 'silver',
    name: 'Quiz Enthusiast',
    description: 'Complete 10 quizzes.',
    iconUrl:
      'https://images.unsplash.com/photo-1522202176988-66273c2fd55f?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000003',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_completed', threshold: 10, operator: '>=' },
      },
    ],
  },
  {
    slug: 'hundred-quizzes',
    category: 'quiz',
    type: 'gold',
    name: 'Quiz Master',
    description: 'Complete 100 quizzes.',
    iconUrl:
      'https://images.unsplash.com/photo-1567427017947-545c5f8d16ad?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000004',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_completed', threshold: 100, operator: '>=' },
      },
    ],
  },
  // Pass badges
  {
    slug: 'first-pass',
    category: 'quiz',
    type: 'bronze',
    name: 'Passer',
    description: 'Pass your first quiz on the first attempt.',
    iconUrl:
      'https://images.unsplash.com/photo-1513151233558-d860c5398176?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000005',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_passed', threshold: 1, operator: '>=' },
      },
    ],
  },
  {
    slug: 'five-passes',
    category: 'quiz',
    type: 'silver',
    name: 'Consistent Performer',
    description: 'Pass 5 quizzes.',
    iconUrl:
      'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000006',
        ruleType: 'count',
        priority: 0,
        config: { metric: 'quizzes_passed', threshold: 5, operator: '>=' },
      },
    ],
  },
  // Streak badges
  {
    slug: 'streak-3',
    category: 'consistency',
    type: 'bronze',
    name: 'On a Roll',
    description: 'Maintain a 3-day learning streak.',
    iconUrl:
      'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000007',
        ruleType: 'streak',
        priority: 0,
        config: { metric: 'streak_days', threshold: 3, operator: '>=' },
      },
    ],
  },
  {
    slug: 'streak-7',
    category: 'consistency',
    type: 'silver',
    name: 'Week Warrior',
    description: 'Maintain a 7-day learning streak.',
    iconUrl:
      'https://images.unsplash.com/photo-1504608524841-42fe6f032b4b?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000008',
        ruleType: 'streak',
        priority: 0,
        config: { metric: 'streak_days', threshold: 7, operator: '>=' },
      },
    ],
  },
  {
    slug: 'streak-30',
    category: 'consistency',
    type: 'gold',
    name: 'Monthly Champion',
    description: 'Maintain a 30-day learning streak.',
    iconUrl:
      'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000009',
        ruleType: 'streak',
        priority: 0,
        config: { metric: 'streak_days', threshold: 30, operator: '>=' },
      },
    ],
  },
  // XP badges
  {
    slug: 'xp-100',
    category: 'xp',
    type: 'bronze',
    name: 'Point Collector',
    description: 'Earn 100 XP total.',
    iconUrl:
      'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000010',
        ruleType: 'xp_total',
        priority: 0,
        config: { metric: 'xp_total', threshold: 100, operator: '>=' },
      },
    ],
  },
  {
    slug: 'xp-1000',
    category: 'xp',
    type: 'silver',
    name: 'XP Master',
    description: 'Earn 1,000 XP total.',
    iconUrl:
      'https://images.unsplash.com/photo-1550684848-fac1c5b4e853?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000011',
        ruleType: 'xp_total',
        priority: 0,
        config: { metric: 'xp_total', threshold: 1000, operator: '>=' },
      },
    ],
  },
  {
    slug: 'xp-5000',
    category: 'xp',
    type: 'gold',
    name: 'XP Legend',
    description: 'Earn 5,000 XP total.',
    iconUrl:
      'https://images.unsplash.com/photo-1419242902214-272b3f66ee7a?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000012',
        ruleType: 'xp_total',
        priority: 0,
        config: { metric: 'xp_total', threshold: 5000, operator: '>=' },
      },
    ],
  },
  // Perfect score badges
  {
    slug: 'perfect-score',
    category: 'quiz',
    type: 'platinum',
    name: 'Perfectionist',
    description: 'Get a perfect score on any quiz.',
    iconUrl:
      'https://images.unsplash.com/photo-1534447677768-be436bb09401?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000015',
        ruleType: 'perfect_score',
        priority: 0,
        config: { metric: 'perfect_scores', threshold: 1, operator: '>=' },
      },
    ],
  },
  {
    slug: 'perfect-ten',
    category: 'quiz',
    type: 'diamond',
    name: 'Perfectionist Elite',
    description: 'Get 10 perfect scores.',
    iconUrl:
      'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000016',
        ruleType: 'perfect_score',
        priority: 0,
        config: { metric: 'perfect_scores', threshold: 10, operator: '>=' },
      },
    ],
  },
  // Rank badges
  {
    slug: 'rank-top-100',
    category: 'ranking',
    type: 'silver',
    name: 'Expert',
    description: 'Reach Top 100 globally.',
    iconUrl:
      'https://images.unsplash.com/photo-1517245386807-bb43f82c33c4?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000017',
        ruleType: 'rank',
        priority: 0,
        config: { metric: 'global_rank', threshold: 100, operator: '<=' },
      },
    ],
  },
  {
    slug: 'rank-top-10',
    category: 'ranking',
    type: 'gold',
    name: 'Elite',
    description: 'Reach Top 10 globally.',
    iconUrl:
      'https://images.unsplash.com/photo-1533227268428-f9ed0900fb3b?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000018',
        ruleType: 'rank',
        priority: 0,
        config: { metric: 'global_rank', threshold: 10, operator: '<=' },
      },
    ],
  },
  {
    slug: 'rank-1',
    category: 'ranking',
    type: 'diamond',
    name: 'Champion',
    description: 'Reach rank #1 globally.',
    iconUrl:
      'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000019',
        ruleType: 'rank',
        priority: 0,
        config: { metric: 'global_rank', threshold: 1, operator: '<=' },
      },
    ],
  },
  // Period rank badges
  {
    slug: 'rank-weekly-top-10',
    category: 'ranking',
    type: 'gold',
    name: 'Weekly Champion',
    description: 'Reach Top 10 in weekly rankings.',
    iconUrl:
      'https://images.unsplash.com/photo-1519834785169-98be25ec3f84?auto=format&fit=crop&w=400&q=80',
    isActive: true,
    rules: [
      {
        ruleId: '70000000-0000-7000-8000-000000000020',
        ruleType: 'rank_period',
        priority: 0,
        config: { metric: 'period_rank', period: 'weekly', threshold: 10, operator: '<=' },
      },
    ],
  },
];

export { BADGE_SEEDS };

export const createBadgesDomain = (): SeedDomain => ({
  domain: 'badges',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    assertUniqueBy(BADGE_SEEDS, (badge) => badge.slug, 'badge slug');

    const allRuleIds = BADGE_SEEDS.flatMap((badge) => badge.rules);
    assertUniqueBy(allRuleIds, (rule) => rule.ruleId, 'badge ruleId');

    const badgeUpsertValues = BADGE_SEEDS.map((badge) => ({
      slug: normalizeSlug(badge.slug),
      category: badge.category,
      type: badge.type,
      name: badge.name.trim(),
      description: badge.description.trim(),
      iconUrl: badge.iconUrl ?? null,
      isActive: badge.isActive,
      updatedAt: ctx.nowIso,
    }));

    const touchedBadgeRows = await tx
      .insert(badges)
      .values(badgeUpsertValues)
      .onConflictDoUpdate({
        target: badges.slug,
        set: {
          category: sql`excluded.category`,
          type: sql`excluded.type`,
          name: sql`excluded.name`,
          description: sql`excluded.description`,
          iconUrl: sql`excluded.icon_url`,
          isActive: sql`excluded.is_active`,
          updatedAt: ctx.nowIso,
        },
      })
      .returning({
        badgeId: badges.badgeId,
        slug: badges.slug,
        name: badges.name,
        createdAt: badges.createdAt,
        updatedAt: badges.updatedAt,
        inserted: sql<boolean>`xmax = 0`,
      });

    const slugToBadgeId = new Map<string, string>();
    for (const row of touchedBadgeRows) {
      slugToBadgeId.set(row.slug, row.badgeId);
    }

    const ruleUpsertValues = BADGE_SEEDS.flatMap((badge) => {
      const badgeId = slugToBadgeId.get(normalizeSlug(badge.slug));
      if (!badgeId) return [];

      return badge.rules.map((rule) => ({
        ruleId: rule.ruleId,
        badgeId,
        ruleType: rule.ruleType,
        priority: rule.priority ?? 0,
        config: rule.config,
        isActive: rule.isActive ?? true,
      }));
    });

    let rulesInserted = 0;
    let rulesUpdated = 0;
    if (ruleUpsertValues.length > 0) {
      const touchedRules = await tx
        .insert(badgeRules)
        .values(ruleUpsertValues)
        .onConflictDoUpdate({
          target: badgeRules.ruleId,
          set: {
            badgeId: sql`excluded.badge_id`,
            ruleType: sql`excluded.rule_type`,
            priority: sql`excluded.priority`,
            config: sql`excluded.config`,
            isActive: sql`excluded.is_active`,
          },
        })
        .returning({ inserted: sql<boolean>`xmax = 0` });

      rulesInserted = touchedRules.filter((row) => row.inserted).length;
      rulesUpdated = touchedRules.length - rulesInserted;
    }

    const inserted = touchedBadgeRows.filter((row) => row.inserted).length;
    const updated = touchedBadgeRows.length - inserted;
    const skipped = BADGE_SEEDS.length - touchedBadgeRows.length;

    const rowBySlug = new Map(touchedBadgeRows.map((row) => [row.slug, row]));

    for (const badge of BADGE_SEEDS) {
      const normalizedSlug = normalizeSlug(badge.slug);
      const row = rowBySlug.get(normalizedSlug);
      const rulesDetail = badge.rules.map((r) => ({
        ruleId: r.ruleId,
        ruleType: r.ruleType,
        priority: r.priority ?? 0,
        config: r.config,
        isActive: r.isActive ?? true,
      }));

      recorder.record({
        kind: 'Badges',
        id: badge.slug,
        fields: {
          slug: badge.slug,
          category: badge.category,
          name: badge.name,
          type: badge.type,
          rules: String(badge.rules.length),
        },
        details: {
          badgeId: row?.badgeId ?? slugToBadgeId.get(normalizedSlug) ?? null,
          slug: badge.slug,
          category: badge.category,
          type: badge.type,
          name: badge.name,
          description: badge.description,
          iconUrl: badge.iconUrl ?? null,
          isActive: badge.isActive,
          rules: rulesDetail,
          createdAt: row?.createdAt ?? null,
          updatedAt: row?.updatedAt ?? null,
        },
      });
    }

    return [
      { domain: 'badges', inserted, updated, skipped },
      { domain: 'badge_rules', inserted: rulesInserted, updated: rulesUpdated, skipped: 0 },
    ];
  },
});
