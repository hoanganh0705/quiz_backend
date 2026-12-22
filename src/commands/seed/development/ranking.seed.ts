import { sql } from 'drizzle-orm';
import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { rankHistory, rankingMilestones, userRanking } from '@/core/database/schema';

type RankingPeriodSeed = 'daily' | 'weekly' | 'monthly' | 'all_time';
type RankingMilestoneSeed =
  'TOP_10000' | 'TOP_1000' | 'TOP_100' | 'TOP_50' | 'TOP_10' | 'TOP_3' | 'TOP_1';

type RankHistorySeed = {
  historyId: string;
  period: RankingPeriodSeed;
  daysAgo: number;
  rank: number;
  xp: number;
};

type RankingMilestoneRowSeed = {
  id: string;
  milestone: RankingMilestoneSeed;
  rank: number;
  daysAgo: number;
};

type UserRankingSeed = {
  username: string;
  allTimeXp: number;
  weeklyXp: number;
  monthlyXp: number;
  dailyXp: number;
  allTimeRank: number | null;
  weeklyRank: number | null;
  monthlyRank: number | null;
  dailyRank: number | null;
  peakAllTimeRank: number | null;
  peakWeeklyRank: number | null;
  peakMonthlyRank: number | null;
  peakDailyRank: number | null;
  lastActivityDaysAgo: number | null;
  history: RankHistorySeed[];
  milestones: RankingMilestoneRowSeed[];
};

const DAY_MS = 86_400_000;

// XP totals aligned with seeded attempts + daily challenge:
// - power_user: 5 passing attempts (100+250+500+200+120 = 1,170) + daily challenge (100) = 1,270 XP
// - learner_user: 3 passing attempts (100+200+180 = 480) = 480 XP
const USER_RANKING_SEEDS: readonly UserRankingSeed[] = [
  {
    username: 'power_user',
    allTimeXp: 1270,
    weeklyXp: 1270,
    monthlyXp: 1270,
    dailyXp: 220,
    allTimeRank: 1,
    weeklyRank: 1,
    monthlyRank: 1,
    dailyRank: 1,
    peakAllTimeRank: 1,
    peakWeeklyRank: 1,
    peakMonthlyRank: 1,
    peakDailyRank: 1,
    lastActivityDaysAgo: 0,
    history: [
      {
        historyId: '31111111-1111-7111-8111-111111111111',
        period: 'weekly',
        daysAgo: 7,
        rank: 2,
        xp: 600,
      },
      {
        historyId: '31111111-1111-7111-8111-111111111112',
        period: 'monthly',
        daysAgo: 30,
        rank: 1,
        xp: 1270,
      },
    ],
    milestones: [
      { id: '41111111-1111-7111-8111-111111111111', milestone: 'TOP_10', rank: 1, daysAgo: 2 },
      { id: '41111111-1111-7111-8111-111111111112', milestone: 'TOP_3', rank: 1, daysAgo: 2 },
      { id: '41111111-1111-7111-8111-111111111113', milestone: 'TOP_1', rank: 1, daysAgo: 1 },
    ],
  },
  {
    username: 'learner_user',
    allTimeXp: 480,
    weeklyXp: 480,
    monthlyXp: 480,
    dailyXp: 180,
    allTimeRank: 2,
    weeklyRank: 2,
    monthlyRank: 2,
    dailyRank: 2,
    peakAllTimeRank: 2,
    peakWeeklyRank: 2,
    peakMonthlyRank: 2,
    peakDailyRank: 2,
    lastActivityDaysAgo: 1,
    history: [
      {
        historyId: '32222222-2222-7222-8222-222222222221',
        period: 'weekly',
        daysAgo: 7,
        rank: 3,
        xp: 200,
      },
      {
        historyId: '32222222-2222-7222-8222-222222222222',
        period: 'monthly',
        daysAgo: 30,
        rank: 2,
        xp: 480,
      },
    ],
    milestones: [
      { id: '42222222-2222-7222-8222-222222222221', milestone: 'TOP_10', rank: 2, daysAgo: 2 },
      { id: '42222222-2222-7222-8222-222222222222', milestone: 'TOP_3', rank: 2, daysAgo: 1 },
    ],
  },
  {
    username: 'content_author',
    allTimeXp: 0,
    weeklyXp: 0,
    monthlyXp: 0,
    dailyXp: 0,
    allTimeRank: null,
    weeklyRank: null,
    monthlyRank: null,
    dailyRank: null,
    peakAllTimeRank: null,
    peakWeeklyRank: null,
    peakMonthlyRank: null,
    peakDailyRank: null,
    lastActivityDaysAgo: null,
    history: [],
    milestones: [],
  },
  {
    username: 'admin_master',
    allTimeXp: 0,
    weeklyXp: 0,
    monthlyXp: 0,
    dailyXp: 0,
    allTimeRank: null,
    weeklyRank: null,
    monthlyRank: null,
    dailyRank: null,
    peakAllTimeRank: null,
    peakWeeklyRank: null,
    peakMonthlyRank: null,
    peakDailyRank: null,
    lastActivityDaysAgo: null,
    history: [],
    milestones: [],
  },
  {
    username: 'community_moderator',
    allTimeXp: 0,
    weeklyXp: 0,
    monthlyXp: 0,
    dailyXp: 0,
    allTimeRank: null,
    weeklyRank: null,
    monthlyRank: null,
    dailyRank: null,
    peakAllTimeRank: null,
    peakWeeklyRank: null,
    peakMonthlyRank: null,
    peakDailyRank: null,
    lastActivityDaysAgo: null,
    history: [],
    milestones: [],
  },
];

const utcStartOfDayIso = (nowMs: number, daysAgo = 0): string => {
  const d = new Date(nowMs - daysAgo * DAY_MS);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

export const createRankingDomain = (): SeedDomain => ({
  domain: 'ranking',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const nowMs = new Date(ctx.nowIso).getTime();
    const todayStartIso = utcStartOfDayIso(nowMs, 0);
    const monthStart = new Date(nowMs);
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const monthStartIso = monthStart.toISOString();

    const lookup = new SeedLookup(tx);
    let rankingInserted = 0;
    let rankingUpdated = 0;
    let historyInserted = 0;
    let historySkipped = 0;
    let milestonesInserted = 0;
    let milestonesSkipped = 0;

    for (const seed of USER_RANKING_SEEDS) {
      const userId = await lookup.userIdByUsername(seed.username);
      const activityIso =
        seed.lastActivityDaysAgo !== null
          ? new Date(nowMs - seed.lastActivityDaysAgo * DAY_MS).toISOString()
          : null;
      const peakAllTimeRankAchievedAt = seed.peakAllTimeRank !== null ? activityIso : null;
      const peakWeeklyRankAchievedAt = seed.peakWeeklyRank !== null ? activityIso : null;
      const peakMonthlyRankAchievedAt = seed.peakMonthlyRank !== null ? activityIso : null;
      const peakDailyRankAchievedAt = seed.peakDailyRank !== null ? activityIso : null;

      const [touched] = await tx
        .insert(userRanking)
        .values({
          userId,
          allTimeXp: seed.allTimeXp,
          weeklyXp: seed.weeklyXp,
          monthlyXp: seed.monthlyXp,
          dailyXp: seed.dailyXp,
          allTimeRank: seed.allTimeRank,
          weeklyRank: seed.weeklyRank,
          monthlyRank: seed.monthlyRank,
          dailyRank: seed.dailyRank,
          updatedAt: ctx.nowIso,
          lastWeeklyResetAt: todayStartIso,
          lastMonthlyResetAt: monthStartIso,
          lastDailyResetAt: todayStartIso,
          peakAllTimeRank: seed.peakAllTimeRank,
          peakAllTimeRankAchievedAt,
          peakWeeklyRank: seed.peakWeeklyRank,
          peakWeeklyRankAchievedAt,
          peakMonthlyRank: seed.peakMonthlyRank,
          peakMonthlyRankAchievedAt,
          peakDailyRank: seed.peakDailyRank,
          peakDailyRankAchievedAt,
          lastActivityAt: activityIso,
          isDirty: false,
        })
        .onConflictDoUpdate({
          target: userRanking.userId,
          set: {
            allTimeXp: seed.allTimeXp,
            weeklyXp: seed.weeklyXp,
            monthlyXp: seed.monthlyXp,
            dailyXp: seed.dailyXp,
            allTimeRank: seed.allTimeRank,
            weeklyRank: seed.weeklyRank,
            monthlyRank: seed.monthlyRank,
            dailyRank: seed.dailyRank,
            updatedAt: ctx.nowIso,
            lastWeeklyResetAt: todayStartIso,
            lastMonthlyResetAt: monthStartIso,
            lastDailyResetAt: todayStartIso,
            peakAllTimeRank: seed.peakAllTimeRank,
            peakAllTimeRankAchievedAt,
            peakWeeklyRank: seed.peakWeeklyRank,
            peakWeeklyRankAchievedAt,
            peakMonthlyRank: seed.peakMonthlyRank,
            peakMonthlyRankAchievedAt,
            peakDailyRank: seed.peakDailyRank,
            peakDailyRankAchievedAt,
            lastActivityAt: activityIso,
            isDirty: false,
          },
        })
        .returning({ inserted: sql<boolean>`xmax = 0` });

      if (touched?.inserted) {
        rankingInserted += 1;
      } else {
        rankingUpdated += 1;
      }

      for (const history of seed.history) {
        const snapshotDate = utcStartOfDayIso(nowMs, history.daysAgo);
        const inserted = await tx
          .insert(rankHistory)
          .values({
            historyId: history.historyId,
            userId,
            period: history.period,
            snapshotDate,
            rank: history.rank,
            xp: history.xp,
            recordedAt: ctx.nowIso,
          })
          .onConflictDoNothing()
          .returning({ historyId: rankHistory.historyId });

        historyInserted += inserted.length;
        if (inserted.length === 0) historySkipped += 1;
      }

      for (const milestone of seed.milestones) {
        const achievedAt = new Date(nowMs - milestone.daysAgo * DAY_MS).toISOString();
        const inserted = await tx
          .insert(rankingMilestones)
          .values({
            id: milestone.id,
            userId,
            milestone: milestone.milestone,
            rank: milestone.rank,
            achievedAt,
          })
          .onConflictDoNothing()
          .returning({ id: rankingMilestones.id });

        milestonesInserted += inserted.length;
        if (inserted.length === 0) milestonesSkipped += 1;
      }

      logger.info(
        `Ranking seeded for ${seed.username}: allTimeRank=${seed.allTimeRank ?? 'unranked'} xp=${seed.allTimeXp}`,
      );

      recorder.record({
        kind: 'User Rankings',
        id: seed.username,
        fields: {
          username: seed.username,
          allTimeRank: String(seed.allTimeRank ?? 'unranked'),
          allTimeXp: String(seed.allTimeXp),
          weeklyXp: String(seed.weeklyXp),
          monthlyXp: String(seed.monthlyXp),
          peakAllTimeRank: String(seed.peakAllTimeRank ?? 'none'),
        },
        details: {
          userId,
          username: seed.username,
          allTimeXp: seed.allTimeXp,
          weeklyXp: seed.weeklyXp,
          monthlyXp: seed.monthlyXp,
          dailyXp: seed.dailyXp,
          allTimeRank: seed.allTimeRank,
          lastActivityAt: activityIso,
        },
      });
    }

    return [
      {
        domain: 'user_ranking',
        inserted: rankingInserted,
        updated: rankingUpdated,
        skipped: 0,
      },
      {
        domain: 'rank_history',
        inserted: historyInserted,
        updated: 0,
        skipped: historySkipped,
      },
      {
        domain: 'ranking_milestones',
        inserted: milestonesInserted,
        updated: 0,
        skipped: milestonesSkipped,
      },
    ];
  },
});
