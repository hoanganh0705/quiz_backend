import { Inject, Injectable } from '@nestjs/common';

import { and, eq, isNull, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { commentRows } from '@/core/database/schema';

import type { DrizzleDB } from '@/core/database/database.module';

export type RawHistoryBucketRow = {
  bucket_start: Date | string;
  attempts: number;
  completions: number;
  unique_players: number;
};

@Injectable()
export class QuizStatsHistoryRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async countCommentsForQuiz(quizId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`COUNT(*)::int` })
      .from(commentRows)
      .where(and(eq(commentRows.quizId, quizId), isNull(commentRows.deletedAt)));
    return Number(row?.count ?? 0);
  }

  async fetchRawHistoryBuckets(
    quizId: string,
    days: number,
    bucket: 'day' | 'hour',
  ): Promise<RawHistoryBucketRow[]> {
    const bucketUnit = bucket === 'hour' ? 'hour' : 'day';

    const result = await this.db.execute(sql`
      WITH version_ids AS (
        SELECT quiz_version_id FROM quiz_versions WHERE quiz_id = ${quizId}
      )
      SELECT
        date_trunc(${bucketUnit}, quiz_attempts.started_at AT TIME ZONE 'UTC') AS bucket_start,
        COUNT(*)::int AS attempts,
        COUNT(*) FILTER (WHERE quiz_attempts.status = 'completed')::int AS completions,
        COUNT(DISTINCT quiz_attempts.user_id)::int AS unique_players
      FROM quiz_attempts
      WHERE quiz_attempts.quiz_version_id IN (SELECT quiz_version_id FROM version_ids)
        AND quiz_attempts.started_at >= NOW() - (${days} || ' days')::interval
      GROUP BY 1
    `);

    return (result as unknown as { rows?: RawHistoryBucketRow[] }).rows ?? [];
  }
}
