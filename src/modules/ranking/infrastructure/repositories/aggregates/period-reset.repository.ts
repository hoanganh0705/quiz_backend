/**
 * Period Reset Repository
 *
 * Owns period-reset aggregate operations.
 */

import { Inject, Injectable, Optional } from '@nestjs/common';

import { and, gt, isNull, lt, or, sql } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import * as schema from '@/core/database/schema';
import { userRanking } from '@/core/database/schema';

import {
  TRANSACTIONAL_CONTEXT,
  TransactionalContext,
} from '@/common/interceptors/transactional-context';

import { getXpColumn, RankingPeriod } from '../../../domain/types/ranking.types';
import {
  getDayStartUtc,
  getMonthStartUtc,
  getWeekStartUtc,
} from '../../../domain/utils/ranking-period-time.util';

@Injectable()
export class PeriodResetRepository {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: NodePgDatabase<typeof schema>,
    @InjectPinoLogger(PeriodResetRepository.name)
    private readonly logger: PinoLogger,
    @Optional()
    @Inject(TRANSACTIONAL_CONTEXT)
    private readonly transactionalContext?: TransactionalContext,
  ) {}

  private getPeriodStartUtc(period: RankingPeriod, date: Date): Date {
    switch (period) {
      case RankingPeriod.WEEKLY:
        return getWeekStartUtc(date);
      case RankingPeriod.MONTHLY:
        return getMonthStartUtc(date);
      case RankingPeriod.DAILY:
      default:
        return getDayStartUtc(date);
    }
  }

  private getResetFields(period: RankingPeriod): {
    xpColumn: typeof userRanking.allTimeXp;
    lastResetColumn: typeof userRanking.lastDailyResetAt;
    set: (resetAtIso: string) => Record<string, unknown>;
  } {
    switch (period) {
      case RankingPeriod.WEEKLY: {
        const xpColumn = userRanking.weeklyXp as unknown as typeof userRanking.allTimeXp;
        return {
          xpColumn,
          lastResetColumn:
            userRanking.lastWeeklyResetAt as unknown as typeof userRanking.lastDailyResetAt,
          set: (resetAtIso) => ({
            weeklyXp: 0,
            weeklyRank: null,
            lastWeeklyResetAt: resetAtIso,
            updatedAt: resetAtIso,
          }),
        };
      }
      case RankingPeriod.MONTHLY: {
        const xpColumn = userRanking.monthlyXp as unknown as typeof userRanking.allTimeXp;
        return {
          xpColumn,
          lastResetColumn:
            userRanking.lastMonthlyResetAt as unknown as typeof userRanking.lastDailyResetAt,
          set: (resetAtIso) => ({
            monthlyXp: 0,
            monthlyRank: null,
            lastMonthlyResetAt: resetAtIso,
            updatedAt: resetAtIso,
          }),
        };
      }
      case RankingPeriod.DAILY: {
        const xpColumn = userRanking.dailyXp as unknown as typeof userRanking.allTimeXp;
        return {
          xpColumn,
          lastResetColumn: userRanking.lastDailyResetAt,
          set: (resetAtIso) => ({
            dailyXp: 0,
            dailyRank: null,
            lastDailyResetAt: resetAtIso,
            updatedAt: resetAtIso,
          }),
        };
      }
      case RankingPeriod.ALL_TIME:
      default:
        throw new Error(`Period "${String(period)}" cannot be reset`);
    }
  }

  async resetPeriod(
    period: RankingPeriod,
    resetAt: Date,
    options?: { force?: boolean },
  ): Promise<number> {
    if (period === RankingPeriod.ALL_TIME) {
      throw new Error('All-time rankings cannot be reset');
    }

    const force = options?.force === true;
    const periodLockId =
      period === RankingPeriod.DAILY ? 1 : period === RankingPeriod.WEEKLY ? 2 : 3;
    const xpColumn = getXpColumn(period);
    const rankColumn = xpColumn.replace('_xp', '_rank');
    const lastResetColName =
      period === RankingPeriod.DAILY
        ? 'last_daily_reset_at'
        : period === RankingPeriod.WEEKLY
          ? 'last_weekly_reset_at'
          : 'last_monthly_reset_at';
    const resetAtIso = resetAt.toISOString();
    const periodStartIso = this.getPeriodStartUtc(period, resetAt).toISOString();
    const snapshotDateIso = getDayStartUtc(resetAt).toISOString();
    const resetFields = this.getResetFields(period);

    const runReset = async (tx: NodePgDatabase<typeof schema>): Promise<number> => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('ranking_period_reset'), ${periodLockId})`,
      );

      const historyResetGuard = force
        ? sql``
        : sql`AND (ur.${sql.raw(lastResetColName)} IS NULL OR ur.${sql.raw(lastResetColName)} < ${periodStartIso}::timestamptz)`;

      await tx.execute(sql`
        INSERT INTO rank_history (user_id, period, snapshot_date, rank, xp, recorded_at)
        SELECT
          ur.user_id,
          ${period}::text,
          ${snapshotDateIso}::timestamptz,
          ur.${sql.raw(rankColumn)},
          ur.${sql.raw(xpColumn)},
          ${resetAtIso}::timestamptz
        FROM user_ranking ur
        INNER JOIN users u ON u.user_id = ur.user_id
        WHERE ur.${sql.raw(xpColumn)} > 0
          AND ur.${sql.raw(rankColumn)} IS NOT NULL
          ${historyResetGuard}
          AND u.deleted_at IS NULL
        ON CONFLICT (user_id, period, snapshot_date) DO NOTHING
      `);

      const updateWhere = force
        ? gt(resetFields.xpColumn, 0)
        : and(
            gt(resetFields.xpColumn, 0),
            or(
              isNull(resetFields.lastResetColumn),
              lt(resetFields.lastResetColumn, periodStartIso),
            ),
          );

      const resetResult = (await tx
        .update(userRanking)
        .set(resetFields.set(resetAtIso))
        .where(updateWhere)) as unknown as {
        rowCount?: number | null;
      };

      return resetResult.rowCount ?? 0;
    };

    const existingTx = this.transactionalContext?.getDbClient();
    if (existingTx) {
      return runReset(existingTx as unknown as NodePgDatabase<typeof schema>);
    }

    return this.db.transaction(async (tx) =>
      runReset(tx as unknown as NodePgDatabase<typeof schema>),
    );
  }
}
