import { Inject, Injectable } from '@nestjs/common';

import { and, desc, eq, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { coinTransactions } from '@/core/database/schema';

import { COIN_ECONOMY_LIMITS } from '../../coin.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  ApplyDeltaParams,
  ApplyDeltaResult,
  ApplySpendParams,
  CoinRepositoryPort,
  CoinTransactionRow,
  CoinTx,
  UserWalletRow,
} from '../../domain/ports/coin-repository.port';

type RawQueryResult<T> = {
  rows: T[];
  rowCount?: number | null;
};

type WalletRawRow = {
  userId: string;
  balance: number | string;
  createdAt: string;
  updatedAt: string;
};

type ExistingLedgerRow = {
  transactionId: string;
  amount: number | string;
  balanceAfter: number | string;
  createdAt: string;
};

type SqlExecutor = Pick<DrizzleDB, 'execute'>;

@Injectable()
export class CoinRepository implements CoinRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getWallet(userId: string): Promise<UserWalletRow | null> {
    const result = (await this.db.execute(sql<WalletRawRow>`
      SELECT
        user_id    AS "userId",
        balance    AS "balance",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM user_wallets
      WHERE user_id = ${userId}::uuid
    `)) as RawQueryResult<WalletRawRow>;

    const row = result.rows[0];
    if (!row) return null;
    return {
      userId: row.userId,
      balance: Number(row.balance),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async getWalletBalanceForUpdateInTx(tx: CoinTx, userId: string): Promise<number> {
    const result = (await tx.execute(sql<{ balance: number | string }>`
      SELECT balance
      FROM user_wallets
      WHERE user_id = ${userId}::uuid
      FOR UPDATE
    `)) as RawQueryResult<{ balance: number | string }>;
    return Number(result.rows[0]?.balance ?? 0);
  }

  async acquireAdvisoryLockInTx(tx: CoinTx, lockKey: string): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
  }

  async getDailyEarnCapSum(userId: string, todayUtcMidnight: Date): Promise<number> {
    return this.queryDailyEarnCapSum(this.db, userId, todayUtcMidnight);
  }

  async getDailyEarnCapSumInTx(
    tx: CoinTx,
    userId: string,
    todayUtcMidnight: Date,
  ): Promise<number> {
    return this.queryDailyEarnCapSum(tx, userId, todayUtcMidnight);
  }

  async getAdminDailyAdjustmentSum(adminUserId: string, todayUtcMidnight: Date): Promise<number> {
    return this.queryAdminDailyAdjustmentSum(this.db, adminUserId, todayUtcMidnight);
  }

  async getAdminDailyAdjustmentSumInTx(
    tx: CoinTx,
    adminUserId: string,
    todayUtcMidnight: Date,
  ): Promise<number> {
    return this.queryAdminDailyAdjustmentSum(tx, adminUserId, todayUtcMidnight);
  }

  async listTransactions(params: {
    userId: string;
    cursorCreatedAt: string | null;
    cursorTransactionId: string | null;
    limit: number;
  }): Promise<CoinTransactionRow[]> {
    const { userId, cursorCreatedAt, cursorTransactionId, limit } = params;

    const conditions = [eq(coinTransactions.userId, userId)];
    if (cursorCreatedAt !== null && cursorTransactionId !== null) {
      conditions.push(
        sql`(${coinTransactions.createdAt}, ${coinTransactions.transactionId}) < (${cursorCreatedAt}::timestamptz, ${cursorTransactionId}::uuid)`,
      );
    }

    const rows = await this.db
      .select()
      .from(coinTransactions)
      .where(and(...conditions))
      .orderBy(desc(coinTransactions.createdAt), desc(coinTransactions.transactionId))
      .limit(limit);

    return rows as CoinTransactionRow[];
  }

  async applyDeltaInTx(tx: CoinTx, params: ApplyDeltaParams): Promise<ApplyDeltaResult> {
    const { userId, delta, reason, referenceType, referenceId, idempotencyKey, now, metadata } =
      params;

    const nowIso = now.toISOString();
    const metadataJson = JSON.stringify(metadata ?? {});
    const maxBalance = COIN_ECONOMY_LIMITS.WALLET_BALANCE_MAX;

    // 1. Idempotent replay check BEFORE mutating user_wallets.
    const existing = await this.findExistingLedgerInTx(tx, idempotencyKey);
    if (existing) {
      const wallet = await this.readWalletOrFallbackInTx(
        tx,
        userId,
        Number(existing.balanceAfter),
        existing.createdAt,
      );
      return {
        wallet,
        appliedDelta: 0,
        transactionId: existing.transactionId,
        createdAt: existing.createdAt,
        isReplay: true,
      };
    }

    // 2. Ensure wallet row exists and lock it FOR UPDATE.
    await tx.execute(sql`
      INSERT INTO user_wallets (user_id, balance, created_at, updated_at)
      VALUES (${userId}::uuid, 0, ${nowIso}::timestamptz, ${nowIso}::timestamptz)
      ON CONFLICT (user_id) DO NOTHING
    `);

    const walletResult = (await tx.execute(sql<WalletRawRow>`
      SELECT
        user_id    AS "userId",
        balance    AS "balance",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM user_wallets
      WHERE user_id = ${userId}::uuid
      FOR UPDATE
    `)) as RawQueryResult<WalletRawRow>;

    const lockedWallet = walletResult.rows[0];
    if (!lockedWallet) {
      throw new Error(`CoinRepository.applyDeltaInTx: failed to lock wallet for user ${userId}`);
    }

    const oldBalance = Number(lockedWallet.balance);
    const nextBalance = Math.max(0, Math.min(maxBalance, oldBalance + delta));
    const effectiveDelta = nextBalance - oldBalance;

    // 3. If wallet is already at cap/floor and effectiveDelta === 0, avoid zero-amount
    // ledger rows and preserve SUM(coin_transactions.amount) === user_wallets.balance.
    if (effectiveDelta === 0) {
      return {
        wallet: {
          userId: lockedWallet.userId,
          balance: oldBalance,
          createdAt: lockedWallet.createdAt,
          updatedAt: lockedWallet.updatedAt,
        },
        appliedDelta: 0,
        transactionId: '',
        createdAt: nowIso,
        isReplay: false,
      };
    }

    await tx.execute(sql`
      UPDATE user_wallets
      SET balance = ${nextBalance},
          updated_at = ${nowIso}::timestamptz
      WHERE user_id = ${userId}::uuid
    `);

    const ledgerResult = (await tx.execute(sql<{ transactionId: string; createdAt: string }>`
      INSERT INTO coin_transactions (
        transaction_id, user_id, reason, amount,
        balance_after, reference_type, reference_id,
        idempotency_key, metadata, created_at
      )
      VALUES (
        uuidv7(),
        ${userId}::uuid,
        ${reason},
        ${effectiveDelta},
        ${nextBalance},
        ${referenceType},
        ${referenceId},
        ${idempotencyKey},
        ${metadataJson}::jsonb,
        ${nowIso}::timestamptz
      )
      RETURNING transaction_id AS "transactionId", created_at AS "createdAt"
    `)) as RawQueryResult<{ transactionId: string; createdAt: string }>;

    const inserted = ledgerResult.rows[0];
    if (!inserted) {
      throw new Error(
        `CoinRepository.applyDeltaInTx: failed to insert ledger row for user ${userId} (key=${idempotencyKey})`,
      );
    }

    return {
      wallet: {
        userId: lockedWallet.userId,
        balance: nextBalance,
        createdAt: lockedWallet.createdAt,
        updatedAt: nowIso,
      },
      appliedDelta: effectiveDelta,
      transactionId: inserted.transactionId,
      createdAt: inserted.createdAt,
      isReplay: false,
    };
  }

  async applySpendInTx(tx: CoinTx, params: ApplySpendParams): Promise<ApplyDeltaResult | null> {
    const { userId, cost, reason, referenceType, referenceId, idempotencyKey, now, metadata } =
      params;
    if (!Number.isInteger(cost) || cost <= 0) {
      throw new Error(
        `CoinRepository.applySpendInTx: cost must be a positive integer (got ${cost})`,
      );
    }

    const nowIso = now.toISOString();
    const metadataJson = JSON.stringify(metadata ?? {});
    const delta = -cost;

    // 1. Idempotent replay check BEFORE debiting user_wallets.
    const existing = await this.findExistingLedgerInTx(tx, idempotencyKey);
    if (existing) {
      const wallet = await this.readWalletOrFallbackInTx(
        tx,
        userId,
        Number(existing.balanceAfter),
        existing.createdAt,
      );
      return {
        wallet,
        appliedDelta: Number(existing.amount),
        transactionId: existing.transactionId,
        createdAt: existing.createdAt,
        isReplay: true,
      };
    }

    // 2. Lock wallet FOR UPDATE and check balance.
    const walletResult = (await tx.execute(sql<WalletRawRow>`
      SELECT
        user_id    AS "userId",
        balance    AS "balance",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM user_wallets
      WHERE user_id = ${userId}::uuid
      FOR UPDATE
    `)) as RawQueryResult<WalletRawRow>;

    const lockedWallet = walletResult.rows[0];
    if (!lockedWallet || Number(lockedWallet.balance) < cost) {
      return null;
    }

    const nextBalance = Number(lockedWallet.balance) - cost;

    await tx.execute(sql`
      UPDATE user_wallets
      SET balance = ${nextBalance},
          updated_at = ${nowIso}::timestamptz
      WHERE user_id = ${userId}::uuid
    `);

    const ledgerResult = (await tx.execute(sql<{ transactionId: string; createdAt: string }>`
      INSERT INTO coin_transactions (
        transaction_id, user_id, reason, amount,
        balance_after, reference_type, reference_id,
        idempotency_key, metadata, created_at
      )
      VALUES (
        uuidv7(),
        ${userId}::uuid,
        ${reason},
        ${delta},
        ${nextBalance},
        ${referenceType},
        ${referenceId},
        ${idempotencyKey},
        ${metadataJson}::jsonb,
        ${nowIso}::timestamptz
      )
      RETURNING transaction_id AS "transactionId", created_at AS "createdAt"
    `)) as RawQueryResult<{ transactionId: string; createdAt: string }>;

    const inserted = ledgerResult.rows[0];
    if (!inserted) {
      throw new Error(
        `CoinRepository.applySpendInTx: failed to insert ledger row for user ${userId} (key=${idempotencyKey})`,
      );
    }

    return {
      wallet: {
        userId: lockedWallet.userId,
        balance: nextBalance,
        createdAt: lockedWallet.createdAt,
        updatedAt: nowIso,
      },
      appliedDelta: delta,
      transactionId: inserted.transactionId,
      createdAt: inserted.createdAt,
      isReplay: false,
    };
  }

  async getDailyTipCount(userId: string, todayUtcMidnight: Date): Promise<number> {
    return this.queryDailyTipCount(this.db, userId, todayUtcMidnight);
  }

  async getDailyTipCountInTx(tx: CoinTx, userId: string, todayUtcMidnight: Date): Promise<number> {
    return this.queryDailyTipCount(tx, userId, todayUtcMidnight);
  }

  async userBadgeIsOwnedInTx(tx: CoinTx, userId: string, userBadgeId: string): Promise<boolean> {
    const result = (await tx.execute(sql<{ exists: boolean }>`
      SELECT EXISTS(
        SELECT 1 FROM user_badges
        WHERE user_badge_id = ${userBadgeId}::uuid
          AND user_id = ${userId}::uuid
          AND revoked_at IS NULL
      ) AS "exists"
    `)) as RawQueryResult<{ exists: boolean }>;
    return Boolean(result.rows[0]?.exists);
  }

  async getActiveSuppression(
    userId: string,
    quizId: string,
    nowIso: string,
  ): Promise<{ suppressionId: string; expiresAt: string } | null> {
    return this.queryActiveSuppression(this.db, userId, quizId, nowIso);
  }

  async getActiveSuppressionInTx(
    tx: CoinTx,
    userId: string,
    quizId: string,
    nowIso: string,
  ): Promise<{ suppressionId: string; expiresAt: string } | null> {
    return this.queryActiveSuppression(tx, userId, quizId, nowIso);
  }

  async writeFlairSlotInTx(
    tx: CoinTx,
    params: {
      userId: string;
      userBadgeId: string;
      coinTransactionId: string;
      durationDays: number;
    },
  ): Promise<void> {
    const { userId, userBadgeId, coinTransactionId, durationDays } = params;
    const nowIso = new Date().toISOString();
    const slotEnd = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();

    const lookupRaw = await tx.execute(sql<{
      badgeId: string;
      badgeName: string;
      badgeIconUrl: string | null;
      badgeColor: string | null;
    }>`
      SELECT
        ub.badge_id    AS "badgeId",
        b.name         AS "badgeName",
        b.icon_url     AS "badgeIconUrl",
        b.color        AS "badgeColor"
      FROM user_badges ub
      INNER JOIN badges b ON b.badge_id = ub.badge_id
      WHERE ub.user_badge_id = ${userBadgeId}::uuid
        AND ub.user_id = ${userId}::uuid
        AND ub.revoked_at IS NULL
      FOR UPDATE
    `);
    const lookup = lookupRaw as {
      rows: Array<{
        badgeId: string;
        badgeName: string;
        badgeIconUrl: string | null;
        badgeColor: string | null;
      }>;
    };
    const badge = lookup.rows[0];
    if (!badge) {
      throw new Error(
        `CoinRepository.writeFlairSlotInTx: userBadgeId ${userBadgeId} not owned by ${userId}`,
      );
    }

    await tx.execute(sql`
      INSERT INTO user_flair_slots (
        user_id, user_badge_id, badge_id,
        badge_name, badge_icon_url, badge_color,
        slot_start, slot_end, coin_transaction_id
      )
      VALUES (
        ${userId}::uuid,
        ${userBadgeId}::uuid,
        ${badge.badgeId}::uuid,
        ${badge.badgeName},
        ${badge.badgeIconUrl ?? ''},
        ${badge.badgeColor},
        ${nowIso}::timestamptz,
        ${slotEnd}::timestamptz,
        ${coinTransactionId}::uuid
      )
      ON CONFLICT (coin_transaction_id) DO NOTHING
    `);
  }

  async writeQuizSuppressionInTx(
    tx: CoinTx,
    params: {
      userId: string;
      quizId: string;
      coinTransactionId: string;
      durationDays: number;
    },
  ): Promise<void> {
    const { userId, quizId, coinTransactionId, durationDays } = params;
    const expiresAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000).toISOString();
    await tx.execute(sql`
      INSERT INTO user_quiz_suppressions (
        user_id, quiz_id, expires_at, coin_transaction_id
      )
      VALUES (
        ${userId}::uuid,
        ${quizId}::uuid,
        ${expiresAt}::timestamptz,
        ${coinTransactionId}::uuid
      )
      ON CONFLICT (coin_transaction_id) DO NOTHING
    `);
  }

  async findTransactionIdByIdempotencyKey(idempotencyKey: string): Promise<string | null> {
    const result = (await this.db.execute(sql<{ transactionId: string }>`
      SELECT transaction_id AS "transactionId"
      FROM coin_transactions
      WHERE idempotency_key = ${idempotencyKey}
      LIMIT 1
    `)) as RawQueryResult<{ transactionId: string }>;
    return result.rows[0]?.transactionId ?? null;
  }

  async findCoinMismatches(): Promise<
    {
      userId: string;
      storedBalance: number;
      expectedBalance: number;
    }[]
  > {
    const result = await this.executeRaw<{
      userId: string;
      storedBalance: number | string;
      expectedBalance: number | string;
    }>(sql`
      SELECT
        w.user_id                                 AS "userId",
        w.balance                                 AS "storedBalance",
        COALESCE(SUM(ct.amount), 0)              AS "expectedBalance"
      FROM user_wallets w
      LEFT JOIN coin_transactions ct
        ON ct.user_id = w.user_id
      WHERE EXISTS (
        SELECT 1 FROM users u
        WHERE u.user_id = w.user_id
          AND u.deleted_at IS NULL
      )
      GROUP BY w.user_id, w.balance
      HAVING w.balance < 0
          OR w.balance <> COALESCE(SUM(ct.amount), 0)
      LIMIT 10000
    `);

    return result.rows.map((row) => ({
      userId: row.userId,
      storedBalance: Number(row.storedBalance),
      expectedBalance: Number(row.expectedBalance),
    }));
  }

  async runInTransaction<T>(
    work: (
      tx: CoinTx,
      helpers: {
        applyDeltaInTx(params: ApplyDeltaParams): Promise<ApplyDeltaResult>;
        applySpendInTx(params: ApplySpendParams): Promise<ApplyDeltaResult | null>;
        writeFlairSlotInTx(params: {
          userId: string;
          userBadgeId: string;
          coinTransactionId: string;
          durationDays: number;
        }): Promise<void>;
        writeQuizSuppressionInTx(params: {
          userId: string;
          quizId: string;
          coinTransactionId: string;
          durationDays: number;
        }): Promise<void>;
      },
    ) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const helpers = {
        applyDeltaInTx: (params: ApplyDeltaParams): Promise<ApplyDeltaResult> =>
          this.applyDeltaInTx(tx, params),
        applySpendInTx: (params: ApplySpendParams): Promise<ApplyDeltaResult | null> =>
          this.applySpendInTx(tx, params),
        writeFlairSlotInTx: (params: {
          userId: string;
          userBadgeId: string;
          coinTransactionId: string;
          durationDays: number;
        }): Promise<void> => this.writeFlairSlotInTx(tx, params),
        writeQuizSuppressionInTx: (params: {
          userId: string;
          quizId: string;
          coinTransactionId: string;
          durationDays: number;
        }): Promise<void> => this.writeQuizSuppressionInTx(tx, params),
      };
      return work(tx, helpers);
    });
  }

  private async findExistingLedgerInTx(
    tx: CoinTx,
    idempotencyKey: string,
  ): Promise<ExistingLedgerRow | null> {
    const result = (await tx.execute(sql<ExistingLedgerRow>`
      SELECT
        transaction_id AS "transactionId",
        amount         AS "amount",
        balance_after  AS "balanceAfter",
        created_at     AS "createdAt"
      FROM coin_transactions
      WHERE idempotency_key = ${idempotencyKey}
      LIMIT 1
    `)) as RawQueryResult<ExistingLedgerRow>;
    return result.rows[0] ?? null;
  }

  private async readWalletOrFallbackInTx(
    tx: CoinTx,
    userId: string,
    fallbackBalance: number,
    fallbackCreatedAt: string,
  ): Promise<UserWalletRow> {
    const result = (await tx.execute(sql<WalletRawRow>`
      SELECT
        user_id    AS "userId",
        balance    AS "balance",
        created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM user_wallets
      WHERE user_id = ${userId}::uuid
    `)) as RawQueryResult<WalletRawRow>;
    const row = result.rows[0];
    if (row) {
      return {
        userId: row.userId,
        balance: Number(row.balance),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    }
    return {
      userId,
      balance: fallbackBalance,
      createdAt: fallbackCreatedAt,
      updatedAt: fallbackCreatedAt,
    };
  }

  private async queryDailyEarnCapSum(
    executor: SqlExecutor,
    userId: string,
    todayUtcMidnight: Date,
  ): Promise<number> {
    const cutoffIso = todayUtcMidnight.toISOString();
    const result = (await executor.execute(sql<{ sum: number | string | null }>`
      SELECT COALESCE(SUM(amount), 0) AS sum
      FROM coin_transactions
      WHERE user_id = ${userId}::uuid
        AND reason IN ('QUIZ_COMPLETION_REWARD', 'QUIZ_PERFECT_BONUS')
        AND amount > 0
        AND created_at >= ${cutoffIso}::timestamptz
    `)) as RawQueryResult<{ sum: number | string | null }>;
    return Number(result.rows[0]?.sum ?? 0);
  }

  private async queryAdminDailyAdjustmentSum(
    executor: SqlExecutor,
    adminUserId: string,
    todayUtcMidnight: Date,
  ): Promise<number> {
    const cutoffIso = todayUtcMidnight.toISOString();
    const result = (await executor.execute(sql<{ sum: number | string | null }>`
      SELECT COALESCE(SUM(ABS(amount)), 0) AS sum
      FROM coin_transactions
      WHERE reason = 'ADMIN_ADJUSTMENT'
        AND metadata->>'adminUserId' = ${adminUserId}
        AND created_at >= ${cutoffIso}::timestamptz
    `)) as RawQueryResult<{ sum: number | string | null }>;
    return Number(result.rows[0]?.sum ?? 0);
  }

  private async queryDailyTipCount(
    executor: SqlExecutor,
    userId: string,
    todayUtcMidnight: Date,
  ): Promise<number> {
    const result = (await executor.execute(sql<{ count: number | string }>`
      SELECT COUNT(*)::int AS "count"
      FROM coin_transactions
      WHERE user_id = ${userId}::uuid
        AND reason = 'TIP_SENT'
        AND created_at >= ${todayUtcMidnight.toISOString()}::timestamptz
    `)) as RawQueryResult<{ count: number | string }>;
    return Number(result.rows[0]?.count ?? 0);
  }

  private async queryActiveSuppression(
    executor: SqlExecutor,
    userId: string,
    quizId: string,
    nowIso: string,
  ): Promise<{ suppressionId: string; expiresAt: string } | null> {
    const result = (await executor.execute(sql<{
      suppressionId: string;
      expiresAt: string;
    }>`
      SELECT suppression_id AS "suppressionId",
             expires_at     AS "expiresAt"
      FROM user_quiz_suppressions
      WHERE user_id = ${userId}::uuid
        AND quiz_id = ${quizId}::uuid
        AND expires_at > ${nowIso}::timestamptz
      ORDER BY expires_at DESC
      LIMIT 1
    `)) as RawQueryResult<{ suppressionId: string; expiresAt: string }>;
    const row = result.rows[0];
    if (!row) return null;
    return { suppressionId: row.suppressionId, expiresAt: row.expiresAt };
  }

  private async executeRaw<T>(query: ReturnType<typeof sql>): Promise<RawQueryResult<T>> {
    const result = await this.db.execute(query);
    return result as RawQueryResult<T>;
  }
}
