import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import { quizAttempts, quizVersions, quizzes, quizAttemptEvents } from '@/core/database/schema';
import { notDeleted } from '@/common/database/soft-delete.helper';
import { ATTEMPT_OUTBOX_PORT, type AttemptOutboxPort } from '../outbox/attempt-outbox.adapter';
import type { AttemptContextType } from '@/modules/attempt/types/attempt.types';
import type {
  AttemptListCursorPayload,
  AttemptListSortField,
} from '@/modules/attempt/mappers/attempt-cursor.mapper';
import type {
  AttemptRow,
  AttemptDetailRow,
  AttemptListRow,
  UserAttemptStatsRow,
  AttemptRepositoryPort,
} from '@/modules/attempt/domain/ports';
import { AttemptNotActiveError } from '@/modules/attempt/domain/errors/attempt-domain.errors';
import { AttemptScoringService } from '@/modules/attempt/domain/attempt-scoring.service';
import { ATTEMPT_NOT_STARTED_OR_FINISHED_MESSAGE } from '@/modules/attempt/attempt.constants';

const QUIZ_COLUMNS = quizzes as unknown as {
  quizId: AnyPgColumn;
  title: AnyPgColumn;
  slug: AnyPgColumn;
  creatorId: AnyPgColumn;
  categoryId: AnyPgColumn;
  deletedAt: AnyPgColumn;
};

const QUIZ_VERSION_COLUMNS = quizVersions as unknown as {
  quizVersionId: AnyPgColumn;
  quizId: AnyPgColumn;
  versionNumber: AnyPgColumn;
  difficulty: AnyPgColumn;
  durationMs: AnyPgColumn;
  passingScorePercent: AnyPgColumn;
  rewardXp: AnyPgColumn;
};

const QUIZ_ATTEMPT_COLUMNS = quizAttempts as unknown as {
  attemptId: AnyPgColumn;
  quizVersionId: AnyPgColumn;
  userId: AnyPgColumn;
  status: AnyPgColumn;
  startedAt: AnyPgColumn;
};

const ATTEMPT_LIST_DEFAULT_SORT: AttemptListSortField = 'createdAt';

@Injectable()
export class AttemptRepository implements AttemptRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(ATTEMPT_OUTBOX_PORT)
    private readonly outboxAdapter: AttemptOutboxPort,
  ) {}

  async getAttemptById(attemptId: string): Promise<AttemptRow | null> {
    const [row] = await this.db
      .select({
        attemptId: quizAttempts.attemptId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        status: quizAttempts.status,
        scorePercent: quizAttempts.scorePercent,
        correctCount: quizAttempts.correctCount,
        startedAt: quizAttempts.startedAt,
        finishedAt: quizAttempts.finishedAt,
        timeTakenMs: quizAttempts.timeTakenMs,
        xpEarned: quizAttempts.xpEarned,
        createdAt: quizAttempts.createdAt,
        updatedAt: quizAttempts.updatedAt,
      })
      .from(quizAttempts)
      .where(eq(quizAttempts.attemptId, attemptId))
      .limit(1);

    return row ?? null;
  }

  async getAttemptDetailById(attemptId: string): Promise<AttemptDetailRow | null> {
    const [row] = await this.db
      .select({
        attemptId: quizAttempts.attemptId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        status: quizAttempts.status,
        scorePercent: quizAttempts.scorePercent,
        correctCount: quizAttempts.correctCount,
        startedAt: quizAttempts.startedAt,
        finishedAt: quizAttempts.finishedAt,
        timeTakenMs: quizAttempts.timeTakenMs,
        xpEarned: quizAttempts.xpEarned,
        createdAt: quizAttempts.createdAt,
        updatedAt: quizAttempts.updatedAt,
        quizId: QUIZ_COLUMNS.quizId,
        quizTitle: QUIZ_COLUMNS.title,
        quizSlug: QUIZ_COLUMNS.slug,
        quizCreatorId: QUIZ_COLUMNS.creatorId,
        versionNumber: QUIZ_VERSION_COLUMNS.versionNumber,
        difficulty: QUIZ_VERSION_COLUMNS.difficulty,
        durationMs: QUIZ_VERSION_COLUMNS.durationMs,
        passingScorePercent: QUIZ_VERSION_COLUMNS.passingScorePercent,
        rewardXp: QUIZ_VERSION_COLUMNS.rewardXp,
      })
      .from(quizAttempts)
      .innerJoin(
        quizVersions,
        eq(QUIZ_ATTEMPT_COLUMNS.quizVersionId, QUIZ_VERSION_COLUMNS.quizVersionId),
      )
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .where(and(eq(QUIZ_ATTEMPT_COLUMNS.attemptId, attemptId), notDeleted(QUIZ_COLUMNS.deletedAt)))
      .limit(1);

    return (row as AttemptDetailRow | undefined) ?? null;
  }

  async getActiveAttemptByUserAndVersion(
    userId: string,
    quizVersionId: string,
  ): Promise<AttemptRow | null> {
    const [row] = await this.db
      .select({
        attemptId: quizAttempts.attemptId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        status: quizAttempts.status,
        scorePercent: quizAttempts.scorePercent,
        correctCount: quizAttempts.correctCount,
        startedAt: quizAttempts.startedAt,
        finishedAt: quizAttempts.finishedAt,
        timeTakenMs: quizAttempts.timeTakenMs,
        xpEarned: quizAttempts.xpEarned,
        createdAt: quizAttempts.createdAt,
        updatedAt: quizAttempts.updatedAt,
      })
      .from(quizAttempts)
      .where(
        and(
          eq(quizAttempts.userId, userId),
          eq(quizAttempts.quizVersionId, quizVersionId),
          eq(quizAttempts.status, 'started'),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  async listAttemptsByUser(params: {
    userId: string;
    limit: number;
    cursor?: AttemptListCursorPayload | null;
    status?: 'started' | 'completed' | 'abandoned';
    quizId?: string;
    categoryId?: string;
    tagId?: string;
    fromDate?: string;
    toDate?: string;
    sortBy: AttemptListSortField;
  }): Promise<AttemptListRow[]> {
    const sortBy = params.sortBy ?? ATTEMPT_LIST_DEFAULT_SORT;

    const sortColumn =
      sortBy === 'completedAt'
        ? quizAttempts.finishedAt
        : sortBy === 'score'
          ? quizAttempts.scorePercent
          : quizAttempts.createdAt;

    const cursorCondition = params.cursor
      ? sortBy === 'score'
        ? params.cursor.sortValue === null
          ? and(
              sql`${sortColumn} IS NULL`,
              sql`${quizAttempts.attemptId} < ${params.cursor.attemptId}`,
            )
          : or(
              sql`${sortColumn}::double precision < ${params.cursor.sortValue as number}`,
              and(
                sql`${sortColumn}::double precision = ${params.cursor.sortValue as number}`,
                sql`${quizAttempts.attemptId} < ${params.cursor.attemptId}`,
              ),
              sql`${sortColumn} IS NULL`,
            )
        : sortBy === 'completedAt'
          ? params.cursor.sortValue === null
            ? and(
                sql`${sortColumn} IS NULL`,
                sql`${quizAttempts.attemptId} < ${params.cursor.attemptId}`,
              )
            : or(
                sql`${sortColumn} < ${params.cursor.sortValue as string}`,
                and(
                  eq(sortColumn, params.cursor.sortValue as string),
                  sql`${quizAttempts.attemptId} < ${params.cursor.attemptId}`,
                ),
                sql`${sortColumn} IS NULL`,
              )
          : params.cursor.sortValue === null
            ? sql`false`
            : or(
                sql`${sortColumn} < ${params.cursor.sortValue as string}`,
                and(
                  eq(sortColumn, params.cursor.sortValue as string),
                  sql`${quizAttempts.attemptId} < ${params.cursor.attemptId}`,
                ),
              )
      : undefined;

    const filters: SQL[] = [
      eq(quizAttempts.userId, params.userId),
      notDeleted(QUIZ_COLUMNS.deletedAt),
    ];

    if (params.status) {
      filters.push(eq(quizAttempts.status, params.status));
    }

    if (params.quizId) {
      filters.push(eq(QUIZ_COLUMNS.quizId, params.quizId));
    }

    if (params.categoryId) {
      filters.push(sql`${QUIZ_COLUMNS.categoryId} = ${params.categoryId}`);
    }

    if (params.tagId) {
      filters.push(
        sql`EXISTS (
          SELECT 1
          FROM quiz_tags qt
          WHERE qt.quiz_id = ${QUIZ_COLUMNS.quizId}
            AND qt.tag_id = ${params.tagId}
        )`,
      );
    }

    if (params.fromDate) {
      filters.push(sql`${quizAttempts.createdAt} >= ${params.fromDate}`);
    }

    if (params.toDate) {
      filters.push(sql`${quizAttempts.createdAt} <= ${params.toDate}`);
    }

    if (cursorCondition) {
      filters.push(cursorCondition);
    }

    const rows = await this.db
      .select({
        attemptId: quizAttempts.attemptId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        status: quizAttempts.status,
        scorePercent: quizAttempts.scorePercent,
        correctCount: quizAttempts.correctCount,
        startedAt: quizAttempts.startedAt,
        finishedAt: quizAttempts.finishedAt,
        timeTakenMs: quizAttempts.timeTakenMs,
        xpEarned: quizAttempts.xpEarned,
        createdAt: quizAttempts.createdAt,
        updatedAt: quizAttempts.updatedAt,
        quizId: QUIZ_COLUMNS.quizId,
        quizTitle: QUIZ_COLUMNS.title,
        quizSlug: QUIZ_COLUMNS.slug,
        versionNumber: QUIZ_VERSION_COLUMNS.versionNumber,
        difficulty: QUIZ_VERSION_COLUMNS.difficulty,
        sortCompletedAt: quizAttempts.finishedAt,
        sortCreatedAt: quizAttempts.createdAt,
        sortScore: sql<number | null>`${quizAttempts.scorePercent}::double precision`,
      })
      .from(quizAttempts)
      .innerJoin(
        quizVersions,
        eq(QUIZ_ATTEMPT_COLUMNS.quizVersionId, QUIZ_VERSION_COLUMNS.quizVersionId),
      )
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .where(and(...filters))
      .orderBy(
        sortBy === 'createdAt' ? desc(sortColumn) : sql`${sortColumn} DESC NULLS LAST`,
        desc(quizAttempts.attemptId),
      )
      .limit(params.limit + 1);

    return rows as AttemptListRow[];
  }

  async createAttempt(params: {
    userId: string;
    quizVersionId: string;
    contextType: AttemptContextType;
    contextRefId: string | null;
    nowIso: string;
  }): Promise<AttemptRow> {
    const [created] = await this.db
      .insert(quizAttempts)
      .values({
        userId: params.userId,
        quizVersionId: params.quizVersionId,
        contextType: params.contextType,
        contextRefId: params.contextRefId,
        status: 'started',
        startedAt: params.nowIso,
        createdAt: params.nowIso,
        updatedAt: params.nowIso,
      })
      .returning({
        attemptId: quizAttempts.attemptId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        status: quizAttempts.status,
        scorePercent: quizAttempts.scorePercent,
        correctCount: quizAttempts.correctCount,
        startedAt: quizAttempts.startedAt,
        finishedAt: quizAttempts.finishedAt,
        timeTakenMs: quizAttempts.timeTakenMs,
        xpEarned: quizAttempts.xpEarned,
        createdAt: quizAttempts.createdAt,
        updatedAt: quizAttempts.updatedAt,
      });

    return created;
  }

  async abandonAttempt(params: {
    attemptId: string;
    userId: string;
    nowIso: string;
  }): Promise<AttemptRow> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(quizAttempts)
        .set({
          status: 'abandoned',
          finishedAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .where(
          and(
            eq(quizAttempts.attemptId, params.attemptId),
            eq(quizAttempts.userId, params.userId),
            eq(quizAttempts.status, 'started'),
          ),
        )
        .returning({
          attemptId: quizAttempts.attemptId,
          userId: quizAttempts.userId,
          quizVersionId: quizAttempts.quizVersionId,
          contextType: quizAttempts.contextType,
          contextRefId: quizAttempts.contextRefId,
          status: quizAttempts.status,
          scorePercent: quizAttempts.scorePercent,
          correctCount: quizAttempts.correctCount,
          startedAt: quizAttempts.startedAt,
          finishedAt: quizAttempts.finishedAt,
          timeTakenMs: quizAttempts.timeTakenMs,
          xpEarned: quizAttempts.xpEarned,
          createdAt: quizAttempts.createdAt,
          updatedAt: quizAttempts.updatedAt,
        });

      if (!updated) {
        throw new AttemptNotActiveError(ATTEMPT_NOT_STARTED_OR_FINISHED_MESSAGE);
      }

      await tx.insert(quizAttemptEvents).values({
        attemptId: params.attemptId,
        eventType: 'attempt.abandoned',
        payload: {
          abandonedAt: params.nowIso,
        },
      });

      return updated;
    });
  }

  async completeAttemptAndSideEffects(params: {
    attemptId: string;
    quizVersionId: string;
    startedAt: string;
    passingScorePercent: number;
    rewardXp: number;
    nowIso: string;
    quizId: string;
    userId: string;
    xpOutbox?: {
      idempotencyKey: string;
      correlationId?: string;
    };
  }): Promise<{
    completed: AttemptRow;
    preCompletionCount: number;
    totalQuestions: number;
    correctCount: number;
    scorePercent: string;
    timeTakenMs: number;
    xpEarned: number;
  }> {
    return this.db.transaction(async (tx) => {
      // Lock the attempt row first so concurrent submitAnswer / withdrawAnswer /
      // completeAttempt calls serialize cleanly before scoring is computed.
      const [lockedAttempt] = await tx
        .select({ attemptId: quizAttempts.attemptId, status: quizAttempts.status })
        .from(quizAttempts)
        .where(eq(quizAttempts.attemptId, params.attemptId))
        .limit(1)
        .for('update');

      if (!lockedAttempt || lockedAttempt.status !== 'started') {
        throw new AttemptNotActiveError(ATTEMPT_NOT_STARTED_OR_FINISHED_MESSAGE);
      }

      // Compute scoring data and question count inside the locked transaction
      // so answers submitted right before completion are always included.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const scoringResult = await tx.execute<{ total: number | string; correct: number | string }>(
        sql`
          SELECT
            COUNT(*)::int AS total,
            COALESCE(
              SUM(CASE WHEN qao.is_correct THEN 1 ELSE 0 END),
              0
            )::int AS correct
          FROM quiz_attempt_answers qaa
          INNER JOIN quiz_answer_options qao
            ON qaa.selected_option_id = qao.option_id
          WHERE qaa.attempt_id = ${params.attemptId}::uuid
        `,
      );
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const scoringRow = scoringResult.rows[0] as
        { total: number | string; correct: number | string } | undefined;
      const totalAnswers = Number(scoringRow?.total ?? 0);
      const correctCount = Number(scoringRow?.correct ?? 0);

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const questionCountResult = await tx.execute<{ count: number | string }>(sql`
        SELECT COUNT(*)::int AS count
        FROM quiz_questions
        WHERE quiz_version_id = ${params.quizVersionId}::uuid
      `);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const questionCountRow = questionCountResult.rows[0] as
        { count: number | string } | undefined;
      const questionCount = Number(questionCountRow?.count ?? 0);

      const totalQuestions = questionCount > 0 ? questionCount : totalAnswers;
      const timeTakenMs = AttemptScoringService.calculateTimeTakenMs(
        params.startedAt,
        params.nowIso,
      );
      const scorePercent = AttemptScoringService.calculateScorePercent(
        correctCount,
        totalQuestions,
      );
      const xpEarned = AttemptScoringService.calculateXpEarned(
        scorePercent,
        params.passingScorePercent,
        params.rewardXp,
      );

      // Count BEFORE updating so we can atomically determine the milestone
      // inside the same transaction.
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(quizAttempts)
        .where(and(eq(quizAttempts.userId, params.userId), eq(quizAttempts.status, 'completed')));
      const preCompletionCount = countRow?.count ?? 0;

      // Check whether this user has already completed any attempt for this quiz
      // BEFORE marking the current attempt as completed so quiz_stats.total_players
      // increments accurately for distinct players.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const priorPlayerResult = await tx.execute<{ exists: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1
          FROM quiz_attempts qa
          INNER JOIN quiz_versions qv ON qv.quiz_version_id = qa.quiz_version_id
          WHERE qa.user_id = ${params.userId}::uuid
            AND qv.quiz_id = ${params.quizId}::uuid
            AND qa.status = 'completed'
        ) AS exists
      `);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      const hasPriorCompletionForQuiz = Boolean(
        (priorPlayerResult.rows[0] as { exists?: boolean } | undefined)?.exists,
      );
      const playerIncrement = hasPriorCompletionForQuiz ? 0 : 1;

      const [updated] = await tx
        .update(quizAttempts)
        .set({
          status: 'completed',
          scorePercent,
          correctCount,
          timeTakenMs,
          xpEarned,
          finishedAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .where(
          and(eq(quizAttempts.attemptId, params.attemptId), eq(quizAttempts.status, 'started')),
        )
        .returning({
          attemptId: quizAttempts.attemptId,
          userId: quizAttempts.userId,
          quizVersionId: quizAttempts.quizVersionId,
          contextType: quizAttempts.contextType,
          contextRefId: quizAttempts.contextRefId,
          status: quizAttempts.status,
          scorePercent: quizAttempts.scorePercent,
          correctCount: quizAttempts.correctCount,
          startedAt: quizAttempts.startedAt,
          finishedAt: quizAttempts.finishedAt,
          timeTakenMs: quizAttempts.timeTakenMs,
          xpEarned: quizAttempts.xpEarned,
          createdAt: quizAttempts.createdAt,
          updatedAt: quizAttempts.updatedAt,
        });

      if (!updated) {
        throw new AttemptNotActiveError(ATTEMPT_NOT_STARTED_OR_FINISHED_MESSAGE);
      }

      await tx.execute(sql`
        INSERT INTO quiz_stats (
          quiz_id,
          total_attempts,
          total_players,
          avg_score_percent,
          last_attempt_at,
          updated_at
        )
        VALUES (
          ${params.quizId}::uuid,
          1,
          1,
          ${scorePercent}::numeric(5,2),
          ${params.nowIso}::timestamptz,
          ${params.nowIso}::timestamptz
        )
        ON CONFLICT (quiz_id) DO UPDATE SET
          total_attempts = quiz_stats.total_attempts + 1,
          total_players = quiz_stats.total_players + ${playerIncrement},
          avg_score_percent = (
            (quiz_stats.avg_score_percent * quiz_stats.total_attempts + ${scorePercent}::numeric(5,2))
            / (quiz_stats.total_attempts + 1)
          )::numeric(5,2),
          last_attempt_at = ${params.nowIso}::timestamptz,
          updated_at = ${params.nowIso}::timestamptz
      `);

      await tx.insert(quizAttemptEvents).values({
        attemptId: params.attemptId,
        eventType: 'attempt.completed',
        payload: {
          scorePercent,
          correctCount,
          timeTakenMs,
          xpEarned,
          completedAt: params.nowIso,
        },
      });

      if (xpEarned > 0 && params.xpOutbox) {
        await this.outboxAdapter.scheduleXpOutbox(
          {
            userId: params.userId,
            attemptId: params.attemptId,
            amount: xpEarned,
            idempotencyKey: params.xpOutbox.idempotencyKey,
            correlationId: params.xpOutbox.correlationId,
            timestamp: params.nowIso,
          },
          tx,
          params.nowIso,
        );
      }

      const finishedAtIso = params.nowIso;
      await tx.execute(sql`
        UPDATE users u
        SET
          current_streak  = src.new_current,
          longest_streak  = src.new_longest,
          last_streak_day = GREATEST(u.last_streak_day, ${finishedAtIso}::date)
        FROM (
          SELECT
            u.user_id,
            u.current_streak,
            u.longest_streak,
            u.last_streak_day,
            CASE
              WHEN ${finishedAtIso}::date < u.last_streak_day                            THEN u.current_streak
              WHEN ${finishedAtIso}::date = u.last_streak_day                            THEN u.current_streak
              WHEN ${finishedAtIso}::date = u.last_streak_day + INTERVAL '1 day'         THEN u.current_streak + 1
              ELSE 1
            END AS new_current,
            GREATEST(
              u.longest_streak,
              CASE
                WHEN ${finishedAtIso}::date < u.last_streak_day                            THEN u.current_streak
                WHEN ${finishedAtIso}::date = u.last_streak_day                            THEN u.current_streak
                WHEN ${finishedAtIso}::date = u.last_streak_day + INTERVAL '1 day'         THEN u.current_streak + 1
                ELSE 1
              END
            ) AS new_longest
          FROM users u
          WHERE u.user_id = ${params.userId}::uuid AND u.deleted_at IS NULL
        ) src
        WHERE u.user_id = src.user_id
          AND (u.current_streak  IS DISTINCT FROM src.new_current
            OR u.longest_streak  IS DISTINCT FROM src.new_longest
            OR u.last_streak_day IS DISTINCT FROM GREATEST(u.last_streak_day, ${finishedAtIso}::date))
      `);

      return {
        completed: updated,
        preCompletionCount,
        totalQuestions,
        correctCount,
        scorePercent,
        timeTakenMs,
        xpEarned,
      };
    });
  }

  async getUserAttemptStats(userId: string): Promise<UserAttemptStatsRow> {
    // Drizzle raw SQL returns untyped rows
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const result = await this.db.execute(
      sql<{
        totalAttempts: number | string;
        completedAttempts: number | string;
        abandonedAttempts: number | string;
        averageScore: number | string;
        totalTimeTakenMs: number | string;
        lastAttemptAt: string | null;
        favoriteCategoryId: string | null;
        favoriteCategoryName: string | null;
        favoriteTagId: string | null;
        favoriteTagName: string | null;
      }>`
        WITH summary AS (
          SELECT
            COUNT(*)::int AS "totalAttempts",
            COUNT(*) FILTER (WHERE a.status = 'completed')::int AS "completedAttempts",
            COUNT(*) FILTER (WHERE a.status = 'abandoned')::int AS "abandonedAttempts",
            ROUND(
              COALESCE(
                AVG(CASE WHEN a.status = 'completed' THEN a.score_percent::numeric END),
                0
              ),
              2
            ) AS "averageScore",
            COALESCE(SUM(a.time_taken_ms), 0)::bigint AS "totalTimeTakenMs",
            MAX(a.started_at) AS "lastAttemptAt"
          FROM quiz_attempts a
          WHERE a.user_id = ${userId}::uuid
        ),
        category_counts AS (
          SELECT
            c.category_id AS "categoryId",
            c.name AS "name",
            COUNT(*)::bigint AS cnt,
            ROW_NUMBER() OVER (
              ORDER BY COUNT(*) DESC, c.name ASC
            ) AS rn
          FROM quiz_attempts a
          INNER JOIN quiz_versions v ON v.quiz_version_id = a.quiz_version_id
          INNER JOIN quizzes q ON q.quiz_id = v.quiz_id
          INNER JOIN categories c ON c.category_id = q.category_id
          WHERE a.user_id = ${userId}::uuid
            AND c.deleted_at IS NULL
          GROUP BY c.category_id, c.name
        ),
        tag_counts AS (
          SELECT
            t.tag_id AS "tagId",
            t.name AS "name",
            COUNT(*)::bigint AS cnt,
            ROW_NUMBER() OVER (
              ORDER BY COUNT(*) DESC, t.name ASC
            ) AS rn
          FROM quiz_attempts a
          INNER JOIN quiz_versions v ON v.quiz_version_id = a.quiz_version_id
          INNER JOIN quiz_tags qt ON qt.quiz_id = v.quiz_id
          INNER JOIN tags t ON t.tag_id = qt.tag_id
          WHERE a.user_id = ${userId}::uuid
            AND t.deleted_at IS NULL
          GROUP BY t.tag_id, t.name
        )
        SELECT
          s."totalAttempts",
          s."completedAttempts",
          s."abandonedAttempts",
          s."averageScore",
          s."totalTimeTakenMs",
          s."lastAttemptAt",
          (SELECT "categoryId" FROM category_counts WHERE rn = 1) AS "favoriteCategoryId",
          (SELECT name FROM category_counts WHERE rn = 1) AS "favoriteCategoryName",
          (SELECT "tagId" FROM tag_counts WHERE rn = 1) AS "favoriteTagId",
          (SELECT name FROM tag_counts WHERE rn = 1) AS "favoriteTagName"
        FROM summary s
      `,
    );

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    const row = result.rows[0] as
      | {
          totalAttempts: number | string;
          completedAttempts: number | string;
          abandonedAttempts: number | string;
          averageScore: number | string;
          totalTimeTakenMs: number | string;
          lastAttemptAt: string | null;
          favoriteCategoryId: string | null;
          favoriteCategoryName: string | null;
          favoriteTagId: string | null;
          favoriteTagName: string | null;
        }
      | undefined;

    return {
      totalAttempts: Number(row?.totalAttempts ?? 0),
      completedAttempts: Number(row?.completedAttempts ?? 0),
      abandonedAttempts: Number(row?.abandonedAttempts ?? 0),
      averageScore: Number(row?.averageScore ?? 0),
      totalTimeTakenMs: Number(row?.totalTimeTakenMs ?? 0),
      lastAttemptAt: row?.lastAttemptAt ?? null,
      favoriteCategory:
        row?.favoriteCategoryId && row?.favoriteCategoryName
          ? {
              categoryId: row.favoriteCategoryId,
              name: row.favoriteCategoryName,
            }
          : null,
      favoriteTag:
        row?.favoriteTagId && row?.favoriteTagName
          ? { tagId: row.favoriteTagId, name: row.favoriteTagName }
          : null,
    };
  }
}
