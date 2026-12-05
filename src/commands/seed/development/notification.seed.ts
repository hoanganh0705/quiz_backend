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
import {
  notificationChannel,
  notificationPreferences,
  notificationType,
  notifications,
} from '@/core/database/schema';

type NotificationTypeValue = (typeof notificationType.enumValues)[number];
type NotificationChannelValue = (typeof notificationChannel.enumValues)[number];

type NotificationSeed = {
  notificationId: string;
  username: string;
  type: NotificationTypeValue;
  title: string;
  message: string;
  channel: NotificationChannelValue;
  isRead: boolean;
  createdHoursAgo: number;
  readHoursAgo?: number;
  expiresInDays?: number;
  metadata?: Record<string, unknown>;
};

type NotificationPreferenceSeed = {
  username: string;
  inAppEnabled: boolean;
  emailEnabled: boolean;
  pushEnabled: boolean;
  achievementEnabled: boolean;
  tournamentEnabled: boolean;
  rankEnabled: boolean;
  friendEnabled: boolean;
  commentEnabled: boolean;
  summaryEnabled: boolean;
  marketingEnabled: boolean;
  rankImprovementThreshold: number;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const NOTIFICATION_SEEDS: readonly NotificationSeed[] = [
  {
    notificationId: '61111111-1111-7111-8111-111111111111',
    username: 'power_user',
    type: 'rank_achievement',
    title: 'You are #1!',
    message: 'You climbed to rank #1 on the global leaderboard. Keep the momentum going.',
    channel: 'in_app',
    isRead: false,
    createdHoursAgo: 4,
    metadata: { period: 'all_time', rank: 1 },
  },
  {
    notificationId: '61111111-1111-7111-8111-111111111112',
    username: 'power_user',
    type: 'badge_unlocked',
    title: 'Badge Unlocked',
    message: 'You unlocked the "Champion" badge for reaching rank #1 globally.',
    channel: 'in_app',
    isRead: true,
    createdHoursAgo: 4,
    readHoursAgo: 3,
    metadata: { badgeSlug: 'rank-1', badgeName: 'Champion' },
  },
  {
    notificationId: '62222222-2222-7222-8222-222222222221',
    username: 'learner_user',
    type: 'comment_reply',
    title: 'New Reply On Your Comment',
    message: 'Someone replied to your comment on `typeof null`.',
    channel: 'in_app',
    isRead: false,
    createdHoursAgo: 6,
    metadata: {
      quizSlug: 'javascript-fundamentals',
      commentId: '11111111-1111-7111-8111-111111111112',
    },
  },
  {
    notificationId: '62222222-2222-7222-8222-222222222222',
    username: 'learner_user',
    type: 'achievement_earned',
    title: 'New Achievement Earned',
    message: 'You earned the "Point Collector" badge for reaching 100 XP.',
    channel: 'in_app',
    isRead: true,
    createdHoursAgo: 24,
    readHoursAgo: 23,
    metadata: { badgeSlug: 'xp-100', xpTotal: 480 },
  },
  {
    notificationId: '63333333-3333-7333-8333-333333333331',
    username: 'content_author',
    type: 'quiz_review_received',
    title: 'Your Quiz Got A New Review',
    message: 'A learner left a 5-star review on "JavaScript Fundamentals".',
    channel: 'in_app',
    isRead: false,
    createdHoursAgo: 18,
    metadata: { quizSlug: 'javascript-fundamentals', rating: 5 },
  },
  {
    notificationId: '63333333-3333-7333-8333-333333333332',
    username: 'content_author',
    type: 'weekly_summary',
    title: 'Weekly Summary Ready',
    message:
      'Your weekly creator summary is ready with new quiz attempts, reviews, and comment activity.',
    channel: 'email',
    isRead: false,
    createdHoursAgo: 8,
    expiresInDays: 7,
    metadata: { summaryType: 'creator', window: 'weekly' },
  },
  {
    notificationId: '64444444-4444-7444-8444-444444444441',
    username: 'admin_master',
    type: 'system_announcement',
    title: 'Seed Environment Ready',
    message: 'Development seed data has been prepared successfully for demos and QA flows.',
    channel: 'in_app',
    isRead: false,
    createdHoursAgo: 1,
    expiresInDays: 7,
    metadata: { environment: 'development' },
  },
];

const NOTIFICATION_PREFERENCE_SEEDS: readonly NotificationPreferenceSeed[] = [
  {
    username: 'power_user',
    inAppEnabled: true,
    emailEnabled: true,
    pushEnabled: true,
    achievementEnabled: true,
    tournamentEnabled: true,
    rankEnabled: true,
    friendEnabled: true,
    commentEnabled: true,
    summaryEnabled: true,
    marketingEnabled: false,
    rankImprovementThreshold: 1,
    quietHoursStart: null,
    quietHoursEnd: null,
  },
  {
    username: 'learner_user',
    inAppEnabled: true,
    emailEnabled: true,
    pushEnabled: false,
    achievementEnabled: true,
    tournamentEnabled: true,
    rankEnabled: true,
    friendEnabled: true,
    commentEnabled: true,
    summaryEnabled: true,
    marketingEnabled: false,
    rankImprovementThreshold: 3,
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
  },
  {
    username: 'content_author',
    inAppEnabled: true,
    emailEnabled: true,
    pushEnabled: false,
    achievementEnabled: true,
    tournamentEnabled: false,
    rankEnabled: true,
    friendEnabled: true,
    commentEnabled: true,
    summaryEnabled: true,
    marketingEnabled: false,
    rankImprovementThreshold: 5,
    quietHoursStart: '23:00',
    quietHoursEnd: '06:30',
  },
  {
    username: 'admin_master',
    inAppEnabled: true,
    emailEnabled: true,
    pushEnabled: true,
    achievementEnabled: true,
    tournamentEnabled: true,
    rankEnabled: true,
    friendEnabled: true,
    commentEnabled: true,
    summaryEnabled: true,
    marketingEnabled: false,
    rankImprovementThreshold: 5,
    quietHoursStart: null,
    quietHoursEnd: null,
  },
];

export const createNotificationDomain = (): SeedDomain => ({
  domain: 'notifications',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const nowMs = new Date(ctx.nowIso).getTime();
    const lookup = new SeedLookup(tx);
    let prefsInserted = 0;
    let prefsUpdated = 0;
    let notificationsInserted = 0;
    let notificationsSkipped = 0;

    for (const seed of NOTIFICATION_PREFERENCE_SEEDS) {
      const userId = await lookup.userIdByUsername(seed.username);

      const [touched] = await tx
        .insert(notificationPreferences)
        .values({
          userId,
          inAppEnabled: seed.inAppEnabled,
          emailEnabled: seed.emailEnabled,
          pushEnabled: seed.pushEnabled,
          achievementEnabled: seed.achievementEnabled,
          tournamentEnabled: seed.tournamentEnabled,
          rankEnabled: seed.rankEnabled,
          friendEnabled: seed.friendEnabled,
          commentEnabled: seed.commentEnabled,
          summaryEnabled: seed.summaryEnabled,
          marketingEnabled: seed.marketingEnabled,
          rankImprovementThreshold: seed.rankImprovementThreshold,
          quietHoursStart: seed.quietHoursStart,
          quietHoursEnd: seed.quietHoursEnd,
          updatedAt: ctx.nowIso,
          createdAt: ctx.nowIso,
        })
        .onConflictDoUpdate({
          target: notificationPreferences.userId,
          set: {
            inAppEnabled: seed.inAppEnabled,
            emailEnabled: seed.emailEnabled,
            pushEnabled: seed.pushEnabled,
            achievementEnabled: seed.achievementEnabled,
            tournamentEnabled: seed.tournamentEnabled,
            rankEnabled: seed.rankEnabled,
            friendEnabled: seed.friendEnabled,
            commentEnabled: seed.commentEnabled,
            summaryEnabled: seed.summaryEnabled,
            marketingEnabled: seed.marketingEnabled,
            rankImprovementThreshold: seed.rankImprovementThreshold,
            quietHoursStart: seed.quietHoursStart,
            quietHoursEnd: seed.quietHoursEnd,
            updatedAt: ctx.nowIso,
          },
        })
        .returning({ inserted: sql<boolean>`xmax = 0` });

      if (touched?.inserted) {
        prefsInserted += 1;
      } else {
        prefsUpdated += 1;
      }

      recorder.record({
        kind: 'Notification Preferences',
        id: seed.username,
        fields: {
          username: seed.username,
          inAppEnabled: String(seed.inAppEnabled),
          emailEnabled: String(seed.emailEnabled),
          pushEnabled: String(seed.pushEnabled),
          rankImprovementThreshold: String(seed.rankImprovementThreshold),
        },
        details: {
          userId,
          ...seed,
        },
      });
    }

    for (const seed of NOTIFICATION_SEEDS) {
      const userId = await lookup.userIdByUsername(seed.username);
      const createdAt = new Date(nowMs - seed.createdHoursAgo * HOUR_MS).toISOString();
      const readAt = seed.isRead
        ? new Date(nowMs - (seed.readHoursAgo ?? seed.createdHoursAgo) * HOUR_MS).toISOString()
        : null;
      const expiresAt =
        seed.expiresInDays !== undefined
          ? new Date(nowMs + seed.expiresInDays * DAY_MS).toISOString()
          : null;

      const inserted = await tx
        .insert(notifications)
        .values({
          notificationId: seed.notificationId,
          userId,
          type: seed.type,
          title: seed.title,
          message: seed.message,
          metadata: seed.metadata ?? {},
          channel: seed.channel,
          isRead: seed.isRead,
          readAt,
          expiresAt,
          createdAt,
          deletedAt: null,
        })
        .onConflictDoNothing()
        .returning({ notificationId: notifications.notificationId });

      recorder.record({
        kind: 'Notifications',
        id: seed.notificationId,
        fields: {
          notificationId: seed.notificationId,
          username: seed.username,
          type: seed.type,
          channel: seed.channel,
          title: seed.title,
          isRead: String(seed.isRead),
        },
        details: {
          notificationId: seed.notificationId,
          userId,
          username: seed.username,
          type: seed.type,
          title: seed.title,
          message: seed.message,
          metadata: seed.metadata ?? {},
          channel: seed.channel,
          isRead: seed.isRead,
          readAt,
          expiresAt,
          createdAt,
        },
      });

      if (inserted.length === 0) {
        notificationsSkipped += 1;
        continue;
      }

      notificationsInserted += inserted.length;
      logger.info(`Notification seeded: ${seed.type} for ${seed.username}`);
    }

    return [
      {
        domain: 'notification_preferences',
        inserted: prefsInserted,
        updated: prefsUpdated,
        skipped: 0,
      },
      {
        domain: 'notifications',
        inserted: notificationsInserted,
        updated: 0,
        skipped: notificationsSkipped,
      },
    ];
  },
});
