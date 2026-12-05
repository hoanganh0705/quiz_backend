import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { userBadges } from '@/core/database/schema';

type UserBadgeSeed = {
  userBadgeId: string;
  username: string;
  badgeSlug: string;
  daysAgo: number;
  progress?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

const DAY_MS = 86_400_000;

const USER_BADGE_SEEDS: readonly UserBadgeSeed[] = [
  {
    userBadgeId: '51111111-1111-7111-8111-111111111111',
    username: 'learner_user',
    badgeSlug: 'first-quiz',
    daysAgo: 3,
    progress: { quizzesCompleted: 1, threshold: 1 },
    metadata: { source: 'direct_seed', note: 'Completed first quiz' },
  },
  {
    userBadgeId: '51111111-1111-7111-8111-111111111112',
    username: 'learner_user',
    badgeSlug: 'xp-100',
    daysAgo: 2,
    progress: { xpTotal: 480, threshold: 100 },
    metadata: { source: 'ranking_seed' },
  },
  {
    userBadgeId: '52222222-2222-7222-8222-222222222221',
    username: 'power_user',
    badgeSlug: 'first-quiz',
    daysAgo: 5,
    progress: { quizzesCompleted: 1, threshold: 1 },
    metadata: { source: 'direct_seed' },
  },
  {
    userBadgeId: '52222222-2222-7222-8222-222222222222',
    username: 'power_user',
    badgeSlug: 'perfect-score',
    daysAgo: 1,
    progress: { perfectScores: 5, threshold: 1 },
    metadata: {
      source: 'direct_seed',
      note: 'Seeded directly to exercise badge list / revoke endpoints',
    },
  },
  {
    userBadgeId: '52222222-2222-7222-8222-222222222223',
    username: 'power_user',
    badgeSlug: 'rank-1',
    daysAgo: 1,
    progress: { globalRank: 1, threshold: 1 },
    metadata: { source: 'ranking_seed', period: 'all_time' },
  },
  {
    userBadgeId: '53333333-3333-7333-8333-333333333331',
    username: 'content_author',
    badgeSlug: 'rank-top-100',
    daysAgo: 3,
    progress: { globalRank: 3, threshold: 100 },
    metadata: { source: 'ranking_seed', period: 'all_time' },
  },
];

export const createUserBadgeDomain = (): SeedDomain => ({
  domain: 'user_badges',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const nowMs = new Date(ctx.nowIso).getTime();
    const lookup = new SeedLookup(tx);
    let inserted = 0;
    let skipped = 0;

    for (const seed of USER_BADGE_SEEDS) {
      const userId = await lookup.userIdByUsername(seed.username);
      const badgeId = await lookup.badgeIdBySlug(seed.badgeSlug);

      if (!badgeId) {
        logger.warn(
          `User badge seed: badge "${seed.badgeSlug}" not found for ${seed.username}, skipping`,
        );
        skipped += 1;
        continue;
      }

      const earnedAt = new Date(nowMs - seed.daysAgo * DAY_MS).toISOString();

      const touched = await tx
        .insert(userBadges)
        .values({
          userBadgeId: seed.userBadgeId,
          userId,
          badgeId,
          earnedAt,
          badgeVersion: '1.0.0',
          progress: seed.progress ?? {},
          metadata: seed.metadata ?? {},
          expiresAt: null,
          revokedAt: null,
          revocationReason: null,
        })
        .onConflictDoNothing()
        .returning({ userBadgeId: userBadges.userBadgeId });

      recorder.record({
        kind: 'User Badges',
        id: `${seed.username}:${seed.badgeSlug}`,
        fields: {
          username: seed.username,
          badgeSlug: seed.badgeSlug,
          earnedAt,
        },
        details: {
          userBadgeId: seed.userBadgeId,
          userId,
          badgeId,
          badgeSlug: seed.badgeSlug,
          username: seed.username,
          earnedAt,
          badgeVersion: '1.0.0',
          progress: seed.progress ?? {},
          metadata: seed.metadata ?? {},
        },
      });

      if (touched.length === 0) {
        skipped += 1;
        continue;
      }

      inserted += touched.length;
      logger.info(`User badge seeded: ${seed.username} earned "${seed.badgeSlug}"`);
    }

    return [{ domain: 'user_badges', inserted, updated: 0, skipped }];
  },
});
