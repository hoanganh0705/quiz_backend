/**
 * Rank History Repository
 *
 * Owns rank-history aggregate operations.
 */

import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { eq, sql, desc, and, asc, gte, lte } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import * as schema from '@/core/database/schema';
import { rankHistory } from '@/core/database/schema';
import type {
  RankHistoryRow,
  TopMoverRow,
  RankSnapshotPairRow,
} from '../../../domain/ports/ranking-repository.port';
import { RankingPeriod } from '../../../domain/types/ranking.types';

type RawQueryResult<T> = {
  rows: T[];
  rowCount?: number | null;
};

@Injectable()
export class RankHistoryRepository {
  constructor(
    @Inject(DRIZZLE)
    private readonly db: NodePgDatabase<typeof schema>,
    @InjectPinoLogger(RankHistoryRepository.name)
    private readonly logger: PinoLogger,
  ) {}

  private async executeRaw<T>(query: ReturnType<typeof sql>): Promise<RawQueryResult<T>> {
    return await this.db.execute(query);
  }

  async getTopRankedForSnapshot(params: {
    period: RankingPeriod;
    snapshotDate: Date;
    limit: number;
  }): Promise<Array<{ userId: string; rank: number; xp: number }>> {
    const rows = await this.db
      .select({
        userId: rankHistory.userId,
        rank: rankHistory.rank,
        xp: rankHistory.xp,
      })
      .from(rankHistory)
      .where(
        and(
          eq(rankHistory.period, params.period),
          eq(rankHistory.snapshotDate, params.snapshotDate.toISOString()),
        ),
      )
      .orderBy(asc(rankHistory.rank))
      .limit(params.limit);

    return rows;
  }

  async createRankHistory(params: {
    userId: string;
    period: RankingPeriod;
    snapshotDate: Date;
    rank: number;
    xp: number;
    recordedAt?: Date;
  }): Promise<RankHistoryRow> {
    const [result] = await this.db
      .insert(rankHistory)
      .values({
        userId: params.userId,
        period: params.period,
        snapshotDate: params.snapshotDate.toISOString(),
        rank: params.rank,
        xp: params.xp,
        recordedAt: params.recordedAt?.toISOString() ?? new Date().toISOString(),
      })
      .onConflictDoNothing()
      .returning();

    if (result) {
      return result as RankHistoryRow;
    }

    const existing = await this.db.query.rankHistory.findFirst({
      where: and(
        eq(rankHistory.userId, params.userId),
        eq(rankHistory.period, params.period),
        eq(rankHistory.snapshotDate, params.snapshotDate.toISOString()),
      ),
    });

    if (!existing) {
      throw new Error('Failed to persist rank history snapshot');
    }

    return existing as RankHistoryRow;
  }

  async createRankHistoryBatch(
    entries: ReadonlyArray<{
      userId: string;
      period: RankingPeriod;
      snapshotDate: Date;
      rank: number;
      xp: number;
      recordedAt?: Date;
    }>,
  ): Promise<number> {
    if (entries.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const values = entries.map((entry) => ({
      userId: entry.userId,
      period: entry.period,
      snapshotDate: entry.snapshotDate.toISOString(),
      rank: entry.rank,
      xp: entry.xp,
      recordedAt: entry.recordedAt ? entry.recordedAt.toISOString() : nowIso,
    }));

    const result = (await this.db
      .insert(rankHistory)
      .values(values)
      .onConflictDoNothing({
        target: [rankHistory.userId, rankHistory.period, rankHistory.snapshotDate],
      })) as unknown as { rowCount?: number | null };

    return result.rowCount ?? 0;
  }

  async getUserRankingHistory(params: {
    userId: string;
    period: RankingPeriod;
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<RankHistoryRow[]> {
    const conditions = [
      eq(rankHistory.userId, params.userId),
      eq(rankHistory.period, params.period),
    ];

    if (params.from) {
      conditions.push(gte(rankHistory.snapshotDate, params.from.toISOString()));
    }

    if (params.to) {
      conditions.push(lte(rankHistory.snapshotDate, params.to.toISOString()));
    }

    const effectiveLimit = Math.min(Math.max(params.limit ?? 365, 1), 1000);

    const results = await this.db.query.rankHistory.findMany({
      where: and(...conditions),
      orderBy: [asc(rankHistory.snapshotDate), asc(rankHistory.recordedAt)],
      limit: effectiveLimit,
    });

    return results as RankHistoryRow[];
  }

  async getLatestRankSnapshots(params: {
    userId: string;
    period: RankingPeriod;
  }): Promise<RankSnapshotPairRow> {
    const snapshots = await this.db.query.rankHistory.findMany({
      where: and(eq(rankHistory.userId, params.userId), eq(rankHistory.period, params.period)),
      orderBy: [desc(rankHistory.snapshotDate), desc(rankHistory.recordedAt)],
      limit: 2,
    });

    return {
      current: (snapshots[0] as RankHistoryRow | undefined) ?? null,
      previous: (snapshots[1] as RankHistoryRow | undefined) ?? null,
    };
  }

  async getBatchedLatestRankSnapshots(params: {
    tuples: ReadonlyArray<{ userId: string; period: RankingPeriod }>;
  }): Promise<Map<string, Map<RankingPeriod, RankSnapshotPairRow>>> {
    const result: Map<string, Map<RankingPeriod, RankSnapshotPairRow>> = new Map();

    if (params.tuples.length === 0) {
      return result;
    }

    const tupleChunks: ReturnType<typeof sql>[] = params.tuples.map((t) => {
      return sql`(${t.userId}::uuid, ${t.period}::text)`;
    });
    const valuePlaceholders = sql.join(tupleChunks, sql`, `);

    const statement = sql`
      WITH ranked_snapshots AS (
        SELECT
          rh.history_id    AS "historyId",
          rh.user_id       AS "userId",
          rh.period        AS "period",
          rh.rank          AS "rank",
          rh.xp            AS "xp",
          rh.snapshot_date AS "snapshotDate",
          rh.recorded_at   AS "recordedAt",
          ROW_NUMBER() OVER (
            PARTITION BY rh.user_id, rh.period
            ORDER BY rh.snapshot_date DESC, rh.recorded_at DESC
          ) AS rn
        FROM ${rankHistory} rh
        WHERE (rh.user_id, rh.period) IN (${valuePlaceholders})
      )
      SELECT
        "historyId",
        "userId",
        "period",
        "rank",
        "xp",
        "snapshotDate",
        "recordedAt",
        rn
      FROM ranked_snapshots
      WHERE rn <= 2
      ORDER BY "userId", "period", rn ASC
    `;

    const rows = (await this.db.execute(statement)) as unknown as {
      rows: Array<{
        historyId: string;
        userId: string;
        period: string;
        rank: number | string;
        xp: number | string;
        snapshotDate: string;
        recordedAt: string;
        rn: number | string;
      }>;
    };

    for (const row of rows.rows) {
      if (!this.isRankingPeriod(row.period)) {
        continue;
      }
      const period = row.period;

      let byUser = result.get(row.userId);
      if (!byUser) {
        byUser = new Map();
        result.set(row.userId, byUser);
      }

      let pair = byUser.get(period);
      if (!pair) {
        pair = { current: null, previous: null };
        byUser.set(period, pair);
      }

      const snapshot: RankHistoryRow = {
        historyId: row.historyId ?? '',
        userId: row.userId,
        period,
        snapshotDate: row.snapshotDate,
        rank: Number(row.rank),
        xp: Number(row.xp),
        recordedAt: row.recordedAt ?? row.snapshotDate,
      };

      if (Number(row.rn) === 1) {
        pair.current = snapshot;
      } else {
        pair.previous = snapshot;
      }
    }

    return result;
  }

  private isRankingPeriod(value: string): value is RankingPeriod {
    return value === 'daily' || value === 'weekly' || value === 'monthly' || value === 'all_time';
  }

  async getTopMovers(params: { period: RankingPeriod; limit: number }): Promise<TopMoverRow[]> {
    const results = await this.executeRaw<TopMoverRow>(sql`
      WITH ranked_history AS (
        SELECT
          rh.user_id,
          rh.rank,
          rh.snapshot_date,
          rh.recorded_at,
          ROW_NUMBER() OVER (
            PARTITION BY rh.user_id
            ORDER BY rh.snapshot_date DESC, rh.recorded_at DESC
          ) AS snapshot_position
        FROM rank_history rh
        INNER JOIN users u ON u.user_id = rh.user_id
        WHERE rh.period = ${params.period}
          AND u.deleted_at IS NULL
      ),
      paired_snapshots AS (
        SELECT
          current_snapshot.user_id,
          current_snapshot.rank AS current_rank,
          previous_snapshot.rank AS previous_rank,
          previous_snapshot.rank - current_snapshot.rank AS change
        FROM ranked_history current_snapshot
        INNER JOIN ranked_history previous_snapshot
          ON previous_snapshot.user_id = current_snapshot.user_id
         AND previous_snapshot.snapshot_position = 2
        WHERE current_snapshot.snapshot_position = 1
      )
      SELECT
        paired_snapshots.user_id AS "userId",
        u.username AS username,
        paired_snapshots.current_rank AS "currentRank",
        paired_snapshots.previous_rank AS "previousRank",
        paired_snapshots.change AS change
      FROM paired_snapshots
      INNER JOIN users u ON u.user_id = paired_snapshots.user_id
      WHERE paired_snapshots.change > 0
        AND u.deleted_at IS NULL
      ORDER BY paired_snapshots.change DESC, paired_snapshots.current_rank ASC, u.username ASC
      LIMIT ${params.limit}
    `);

    return results.rows;
  }
}
