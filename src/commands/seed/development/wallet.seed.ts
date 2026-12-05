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
import { coinReason, coinTransactions, userWallets } from '@/core/database/schema';
import { COIN_REWARDS } from '@/modules/coins/coin.constants';

type CoinReason = (typeof coinReason.enumValues)[number];

interface WalletTransactionSeed {
  reason: CoinReason;
  amount: number;
  referenceType?: string;
  referenceId?: string;
  metadata: Record<string, unknown>;
}

interface UserWalletSeed {
  username: string;
  transactions: readonly WalletTransactionSeed[];
}

const WALLET_SEEDS: readonly UserWalletSeed[] = [
  {
    username: 'learner_user',
    transactions: [
      {
        reason: 'QUIZ_COMPLETION_REWARD',
        amount: COIN_REWARDS.QUIZ_COMPLETION_REWARD,
        referenceType: 'quiz',
        metadata: { title: 'JavaScript Fundamentals', scorePercent: 80 },
      },
      {
        reason: 'QUIZ_PERFECT_BONUS',
        amount: COIN_REWARDS.QUIZ_PERFECT_BONUS,
        referenceType: 'quiz',
        metadata: { title: 'World History Chronicles', scorePercent: 100 },
      },
      {
        reason: 'STREAK_MILESTONE_REWARD',
        amount: COIN_REWARDS.STREAK_MILESTONE_3_DAYS,
        referenceType: 'streak',
        metadata: { days: 3 },
      },
      {
        reason: 'DAILY_CHALLENGE_REWARD',
        amount: COIN_REWARDS.DAILY_CHALLENGE_REWARD,
        referenceType: 'daily_challenge',
        metadata: { challengeDate: 'recent' },
      },
      {
        reason: 'ADMIN_ADJUSTMENT',
        amount: 200,
        referenceType: 'admin',
        metadata: { note: 'Dev QA starter balance top-up' },
      },
    ],
  },
  {
    username: 'power_user',
    transactions: [
      {
        reason: 'QUIZ_COMPLETION_REWARD',
        amount: COIN_REWARDS.QUIZ_COMPLETION_REWARD,
        referenceType: 'quiz',
        metadata: { title: 'System Design Essentials', scorePercent: 100 },
      },
      {
        reason: 'QUIZ_PERFECT_BONUS',
        amount: COIN_REWARDS.QUIZ_PERFECT_BONUS,
        referenceType: 'quiz',
        metadata: { title: 'Advanced Algorithms', scorePercent: 100 },
      },
      {
        reason: 'TOURNAMENT_PLACEMENT_REWARD',
        amount: COIN_REWARDS.TOURNAMENT_PLACEMENT_REWARD[1],
        referenceType: 'tournament',
        metadata: { tournamentTitle: 'April System Design Cup', rank: 1 },
      },
      {
        reason: 'BADGE_REWARD',
        amount: COIN_REWARDS.BADGE_REWARD,
        referenceType: 'badge',
        metadata: { badgeSlug: 'tournament-win' },
      },
      {
        reason: 'STREAK_MILESTONE_REWARD',
        amount: COIN_REWARDS.STREAK_MILESTONE_7_DAYS,
        referenceType: 'streak',
        metadata: { days: 7 },
      },
      {
        reason: 'DAILY_CHALLENGE_REWARD',
        amount: COIN_REWARDS.DAILY_CHALLENGE_REWARD,
        referenceType: 'daily_challenge',
        metadata: { challengeDate: 'today' },
      },
      {
        reason: 'ADMIN_ADJUSTMENT',
        amount: 500,
        referenceType: 'admin',
        metadata: { note: 'Dev QA power-user balance top-up' },
      },
    ],
  },
  {
    username: 'content_author',
    transactions: [
      {
        reason: 'ADMIN_ADJUSTMENT',
        amount: 1000,
        referenceType: 'admin',
        metadata: { note: 'Creator welcome bonus' },
      },
      {
        reason: 'QUIZ_COMPLETION_REWARD',
        amount: COIN_REWARDS.QUIZ_COMPLETION_REWARD,
        referenceType: 'quiz',
        metadata: { title: 'Author test run', scorePercent: 100 },
      },
    ],
  },
  {
    username: 'admin_master',
    transactions: [
      {
        reason: 'ADMIN_ADJUSTMENT',
        amount: 10_000,
        referenceType: 'admin',
        metadata: { note: 'Admin reserve wallet' },
      },
    ],
  },
  {
    username: 'community_moderator',
    transactions: [
      {
        reason: 'ADMIN_ADJUSTMENT',
        amount: 500,
        referenceType: 'admin',
        metadata: { note: 'Moderator stipend' },
      },
    ],
  },
];

export const createWalletDomain = (): SeedDomain => ({
  domain: 'wallets',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    let insertedWallets = 0;
    let updatedWallets = 0;
    let insertedTxs = 0;
    let skippedTxs = 0;

    for (const seed of WALLET_SEEDS) {
      const userId = await lookup.userIdByUsername(seed.username);
      const derivedBalance = seed.transactions.reduce((sum, item) => sum + item.amount, 0);

      const [walletRow] = await tx
        .insert(userWallets)
        .values({
          userId,
          balance: derivedBalance,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })
        .onConflictDoUpdate({
          target: userWallets.userId,
          set: {
            balance: derivedBalance,
            updatedAt: ctx.nowIso,
          },
        })
        .returning({ inserted: sql<boolean>`xmax = 0` });

      if (walletRow?.inserted) {
        insertedWallets += 1;
      } else {
        updatedWallets += 1;
      }

      let runningBalance = 0;
      const txValues = seed.transactions.map((item, idx) => {
        runningBalance += item.amount;
        return {
          userId,
          reason: item.reason,
          amount: item.amount,
          balanceAfter: runningBalance,
          referenceType: item.referenceType,
          referenceId: item.referenceId,
          idempotencyKey: `seed:wallet:${seed.username}:tx_${idx + 1}`,
          metadata: item.metadata,
          createdAt: ctx.nowIso,
        };
      });

      if (txValues.length > 0) {
        const inserted = await tx
          .insert(coinTransactions)
          .values(txValues)
          .onConflictDoNothing({ target: coinTransactions.idempotencyKey })
          .returning({ transactionId: coinTransactions.transactionId });

        insertedTxs += inserted.length;
        skippedTxs += txValues.length - inserted.length;
      }

      recorder.record({
        kind: 'User Wallets',
        id: seed.username,
        fields: {
          username: seed.username,
          balance: String(derivedBalance),
          transactions: String(seed.transactions.length),
        },
        details: {
          userId,
          username: seed.username,
          balance: derivedBalance,
          transactionCount: seed.transactions.length,
        },
      });

      logger.info(
        `Seeded wallet for "${seed.username}" (balance: ${derivedBalance}, transactions: ${seed.transactions.length})`,
      );
    }

    return [
      {
        domain: 'user_wallets',
        inserted: insertedWallets,
        updated: updatedWallets,
        skipped: 0,
      },
      {
        domain: 'coin_transactions',
        inserted: insertedTxs,
        updated: 0,
        skipped: skippedTxs,
      },
    ];
  },
});
