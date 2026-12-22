import { Inject, Injectable, Optional } from '@nestjs/common';
import { and, count, desc, eq, inArray, isNotNull, lte, ne, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  isPostgresForeignKeyViolation,
  isPostgresUniqueViolation,
} from '@/common/utils/db-error.util';
import { QuizVersionNotFoundError } from '@/modules/quiz/domain/errors';
import { isVipActiveAt } from '@/modules/vip/vip.constants';
import {
  InstanceFullCapacityError,
  InstanceNotFoundError,
  InstanceNotOpenError,
  InstanceOptimisticLockError,
} from '@/modules/instance/domain/errors';
import {
  INSTANCE_NOT_FOUND_MESSAGE,
  INSTANCE_NOT_OPEN_MESSAGE,
} from '@/modules/instance/instance.constants';
import {
  TransactionalContext,
  TRANSACTIONAL_CONTEXT,
} from '@/common/interceptors/transactional-context';
import {
  quizAttemptAnswers,
  quizAttempts,
  quizInstancePlayers,
  quizInstancePlayerStatus,
  quizInstances,
  quizzes,
  quizVersions,
  userProfiles,
  users,
} from '@/core/database/schema';
import type { QuizInstanceRepositoryPort } from '@/modules/instance/domain/ports';

const QUIZ_INSTANCE_COLUMNS = quizInstances as unknown as {
  quizVersionId: AnyPgColumn;
  hostUserId: AnyPgColumn;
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

const QUIZ_COLUMNS = quizzes as unknown as {
  quizId: AnyPgColumn;
  title: AnyPgColumn;
  slug: AnyPgColumn;
  creatorId: AnyPgColumn;
};

@Injectable()
export class QuizInstanceRepository implements QuizInstanceRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional()
    @Inject(TRANSACTIONAL_CONTEXT)
    private readonly transactionalContext?: TransactionalContext,
  ) {}

  /**
   * Translate raw Postgres errors raised while inserting a `quiz_instances`
   * row. Today only one FK violation is recoverable into a domain error:
   * missing `quiz_versions.quiz_version_id` → 404 `QUIZ_VERSION_NOT_FOUND`.
   * Other unique/foreign-key violations bubble up unchanged.
   */
  private mapCreateInstanceError(error: unknown): never {
    if (isPostgresForeignKeyViolation(error)) {
      throw new QuizVersionNotFoundError();
    }
    throw error;
  }

  async createInstanceWithHost(params: {
    quizVersionId: string;
    hostUserId: string;
    maxPlayers: number | null;
    nowIso: string;
  }): Promise<{ instanceId: string; hostPlayerId: string }> {
    const existingTx = this.transactionalContext?.getDbClient() as DrizzleDB | null;

    const executeCreate = async (
      tx: unknown,
    ): Promise<{ instanceId: string; hostPlayerId: string }> => {
      const db = tx as DrizzleDB;

      const [instance] = await db
        .insert(quizInstances)
        .values({
          quizVersionId: params.quizVersionId,
          hostUserId: params.hostUserId,
          maxPlayers: params.maxPlayers,
          status: 'open',
          createdAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .returning({ instanceId: quizInstances.instanceId });

      const [player] = await db
        .insert(quizInstancePlayers)
        .values({
          instanceId: instance.instanceId,
          userId: params.hostUserId,
          status: 'joined',
          joinedAt: params.nowIso,
        })
        .returning({ instancePlayerId: quizInstancePlayers.instancePlayerId });

      return { instanceId: instance.instanceId, hostPlayerId: player.instancePlayerId };
    };

    try {
      if (existingTx) {
        // Already inside a transaction (e.g., a @Transactional controller handler
        // opened an outer transaction) — reuse it as a savepoint.
        return await executeCreate(existingTx);
      }

      return await this.db.transaction(async (tx) => executeCreate(tx));
    } catch (error) {
      this.mapCreateInstanceError(error);
    }
  }

  async getInstanceById(
    instanceId: string,
  ): Promise<import('@/modules/instance/domain/ports').QuizInstanceRow | null> {
    const [row] = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        quizVersionId: quizInstances.quizVersionId,
        hostUserId: quizInstances.hostUserId,
        maxPlayers: quizInstances.maxPlayers,
        status: quizInstances.status,
        createdAt: quizInstances.createdAt,
        startedAt: quizInstances.startedAt,
        closedAt: quizInstances.closedAt,
        updatedAt: quizInstances.updatedAt,
        version: quizInstances.version,
        countdownStartedAt: quizInstances.countdownStartedAt,
      })
      .from(quizInstances)
      .where(eq(quizInstances.instanceId, instanceId))
      .limit(1);

    return row ?? null;
  }

  async getInstanceDetailById(
    instanceId: string,
  ): Promise<import('@/modules/instance/domain/ports').QuizInstanceDetailRow | null> {
    const [row] = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        quizVersionId: quizInstances.quizVersionId,
        hostUserId: quizInstances.hostUserId,
        maxPlayers: quizInstances.maxPlayers,
        status: quizInstances.status,
        createdAt: quizInstances.createdAt,
        startedAt: quizInstances.startedAt,
        closedAt: quizInstances.closedAt,
        updatedAt: quizInstances.updatedAt,
        version: quizInstances.version,
        countdownStartedAt: quizInstances.countdownStartedAt,
        versionNumber: QUIZ_VERSION_COLUMNS.versionNumber,
        difficulty: QUIZ_VERSION_COLUMNS.difficulty,
        durationMs: QUIZ_VERSION_COLUMNS.durationMs,
        passingScorePercent: QUIZ_VERSION_COLUMNS.passingScorePercent,
        rewardXp: QUIZ_VERSION_COLUMNS.rewardXp,
        quizId: QUIZ_COLUMNS.quizId,
        quizTitle: QUIZ_COLUMNS.title,
        quizSlug: QUIZ_COLUMNS.slug,
        quizCreatorId: QUIZ_COLUMNS.creatorId,
        hostUsername: users.username,
        hostDisplayName: userProfiles.displayName,
      })
      .from(quizInstances)
      .innerJoin(
        quizVersions,
        eq(QUIZ_INSTANCE_COLUMNS.quizVersionId, QUIZ_VERSION_COLUMNS.quizVersionId),
      )
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .innerJoin(users, eq(QUIZ_INSTANCE_COLUMNS.hostUserId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(eq(quizInstances.instanceId, instanceId))
      .limit(1);

    return (
      (row as import('@/modules/instance/domain/ports').QuizInstanceDetailRow | undefined) ?? null
    );
  }

  async instanceExists(instanceId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ instanceId: quizInstances.instanceId })
      .from(quizInstances)
      .where(eq(quizInstances.instanceId, instanceId))
      .limit(1);
    return row !== undefined;
  }

  async updateInstanceStatus(params: {
    instanceId: string;
    status: 'open' | 'countdown' | 'running' | 'closed' | 'finished';
    nowIso: string;
    startedAt?: string;
    closedAt?: string;
    countdownStartedAt?: string | null;
    expectedVersion: number;
  }): Promise<{ version: number }> {
    const update: Record<string, unknown> = {
      status: params.status,
      updatedAt: params.nowIso,
      version: sql`${quizInstances.version} + 1`,
    };
    if (params.startedAt) update.startedAt = params.startedAt;
    if (params.closedAt) update.closedAt = params.closedAt;
    if (params.countdownStartedAt !== undefined) {
      update.countdownStartedAt = params.countdownStartedAt;
    }

    const [row] = await this.db
      .update(quizInstances)
      .set(update)
      .where(
        and(
          eq(quizInstances.instanceId, params.instanceId),
          eq(quizInstances.version, params.expectedVersion),
        ),
      )
      .returning({ version: quizInstances.version });

    if (!row) {
      // Either the row was deleted, or another writer transitioned it
      // first. Either way the caller's observed version is stale.
      throw new InstanceOptimisticLockError();
    }

    return { version: row.version };
  }
  async findDueCountdowns(params: { nowIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
      countdownStartedAt: string;
    }>
  > {
    const rows = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        version: quizInstances.version,
        countdownStartedAt: quizInstances.countdownStartedAt,
      })
      .from(quizInstances)
      .where(
        and(
          eq(quizInstances.status, 'countdown'),
          lte(quizInstances.countdownStartedAt, params.nowIso),
          isNotNull(quizInstances.countdownStartedAt),
        ),
      )
      .orderBy(quizInstances.countdownStartedAt)
      .limit(params.limit);

    return rows
      .filter((r): r is typeof r & { countdownStartedAt: string } => r.countdownStartedAt !== null)
      .map((r) => ({
        instanceId: r.instanceId,
        version: r.version,
        countdownStartedAt: r.countdownStartedAt,
      }));
  }

  async findAbandonedInstances(params: { cutoffIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
    }>
  > {
    const rows = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        version: quizInstances.version,
      })
      .from(quizInstances)
      .where(
        and(
          inArray(quizInstances.status, ['open', 'countdown']),
          lte(quizInstances.updatedAt, params.cutoffIso),
        ),
      )
      .orderBy(quizInstances.updatedAt)
      .limit(params.limit);

    return rows;
  }

  async findExpiredRunningInstances(params: { nowIso: string; limit: number }): Promise<
    Array<{
      instanceId: string;
      version: number;
    }>
  > {
    const rows = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        version: quizInstances.version,
      })
      .from(quizInstances)
      .innerJoin(
        quizVersions,
        eq(QUIZ_INSTANCE_COLUMNS.quizVersionId, QUIZ_VERSION_COLUMNS.quizVersionId),
      )
      .where(
        and(
          eq(quizInstances.status, 'running'),
          isNotNull(quizInstances.startedAt),
          sql`${quizInstances.startedAt} + (${QUIZ_VERSION_COLUMNS.durationMs} * interval '1 millisecond') <= ${params.nowIso}::timestamptz`,
        ),
      )
      .orderBy(quizInstances.startedAt)
      .limit(params.limit);

    return rows;
  }

  async getPlayer(
    instanceId: string,
    userId: string,
  ): Promise<import('@/modules/instance/domain/ports').QuizInstancePlayerRow | null> {
    const [row] = await this.db
      .select({
        instancePlayerId: quizInstancePlayers.instancePlayerId,
        instanceId: quizInstancePlayers.instanceId,
        userId: quizInstancePlayers.userId,
        attemptId: quizInstancePlayers.attemptId,
        status: quizInstancePlayers.status,
        joinedAt: quizInstancePlayers.joinedAt,
        leftAt: quizInstancePlayers.leftAt,
      })
      .from(quizInstancePlayers)
      .where(
        and(eq(quizInstancePlayers.instanceId, instanceId), eq(quizInstancePlayers.userId, userId)),
      )
      .limit(1);

    return row ?? null;
  }

  async listPlayers(
    instanceId: string,
  ): Promise<import('@/modules/instance/domain/ports').QuizInstancePlayerRow[]> {
    const rows = await this.db
      .select({
        instancePlayerId: quizInstancePlayers.instancePlayerId,
        instanceId: quizInstancePlayers.instanceId,
        userId: quizInstancePlayers.userId,
        attemptId: quizInstancePlayers.attemptId,
        status: quizInstancePlayers.status,
        joinedAt: quizInstancePlayers.joinedAt,
        leftAt: quizInstancePlayers.leftAt,
      })
      .from(quizInstancePlayers)
      .where(eq(quizInstancePlayers.instanceId, instanceId))
      .orderBy(quizInstancePlayers.joinedAt);

    return rows;
  }

  async addPlayer(params: {
    instanceId: string;
    userId: string;
    nowIso: string;
  }): Promise<import('@/modules/instance/domain/ports').QuizInstancePlayerRow> {
    const [row] = await this.db
      .insert(quizInstancePlayers)
      .values({
        instanceId: params.instanceId,
        userId: params.userId,
        status: 'joined',
        joinedAt: params.nowIso,
      })
      .returning({
        instancePlayerId: quizInstancePlayers.instancePlayerId,
        instanceId: quizInstancePlayers.instanceId,
        userId: quizInstancePlayers.userId,
        attemptId: quizInstancePlayers.attemptId,
        status: quizInstancePlayers.status,
        joinedAt: quizInstancePlayers.joinedAt,
        leftAt: quizInstancePlayers.leftAt,
      });

    return row;
  }

  async joinInstanceAtomic(params: {
    instanceId: string;
    userId: string;
    maxPlayers: number | null;
    nowIso: string;
  }): Promise<{
    joined: boolean;
    player?: import('@/modules/instance/domain/ports').QuizInstancePlayerRow;
  }> {
    const existingTx = this.transactionalContext?.getDbClient() as DrizzleDB | null;

    const executeJoin = async (
      tx: unknown,
    ): Promise<{
      joined: boolean;
      player?: import('@/modules/instance/domain/ports').QuizInstancePlayerRow;
    }> => {
      const db = tx as DrizzleDB;

      const [lockedInstance] = await db
        .select({ status: quizInstances.status })
        .from(quizInstances)
        .where(eq(quizInstances.instanceId, params.instanceId))
        .limit(1)
        .for('update');

      if (!lockedInstance) {
        throw new InstanceNotFoundError(INSTANCE_NOT_FOUND_MESSAGE);
      }

      if (lockedInstance.status !== 'open') {
        throw new InstanceNotOpenError(INSTANCE_NOT_OPEN_MESSAGE);
      }

      const [existing] = await db
        .select({
          instancePlayerId: quizInstancePlayers.instancePlayerId,
          status: quizInstancePlayers.status,
        })
        .from(quizInstancePlayers)
        .where(
          and(
            eq(quizInstancePlayers.instanceId, params.instanceId),
            eq(quizInstancePlayers.userId, params.userId),
          ),
        )
        .limit(1);

      if (existing && existing.status !== 'disconnected') {
        return { joined: false };
      }

      if (params.maxPlayers !== null) {
        const [{ count: currentCount }] = await db
          .select({ count: count() })
          .from(quizInstancePlayers)
          .where(
            and(
              eq(quizInstancePlayers.instanceId, params.instanceId),
              ne(quizInstancePlayers.status, 'disconnected'),
            ),
          );

        if (currentCount >= params.maxPlayers) {
          throw new InstanceFullCapacityError(params.maxPlayers);
        }
      }

      if (existing && existing.status === 'disconnected') {
        const [rejoined] = await db
          .update(quizInstancePlayers)
          .set({
            status: 'joined',
            joinedAt: params.nowIso,
            leftAt: null,
          })
          .where(eq(quizInstancePlayers.instancePlayerId, existing.instancePlayerId))
          .returning({
            instancePlayerId: quizInstancePlayers.instancePlayerId,
            instanceId: quizInstancePlayers.instanceId,
            userId: quizInstancePlayers.userId,
            attemptId: quizInstancePlayers.attemptId,
            status: quizInstancePlayers.status,
            joinedAt: quizInstancePlayers.joinedAt,
            leftAt: quizInstancePlayers.leftAt,
          });

        await db
          .update(quizInstances)
          .set({ updatedAt: params.nowIso })
          .where(eq(quizInstances.instanceId, params.instanceId));

        return {
          joined: true,
          player:
            rejoined as unknown as import('@/modules/instance/domain/ports').QuizInstancePlayerRow,
        };
      }

      try {
        const [player] = await db
          .insert(quizInstancePlayers)
          .values({
            instanceId: params.instanceId,
            userId: params.userId,
            status: 'joined',
            joinedAt: params.nowIso,
          })
          .returning({
            instancePlayerId: quizInstancePlayers.instancePlayerId,
            instanceId: quizInstancePlayers.instanceId,
            userId: quizInstancePlayers.userId,
            attemptId: quizInstancePlayers.attemptId,
            status: quizInstancePlayers.status,
            joinedAt: quizInstancePlayers.joinedAt,
            leftAt: quizInstancePlayers.leftAt,
          });

        await db
          .update(quizInstances)
          .set({ updatedAt: params.nowIso })
          .where(eq(quizInstances.instanceId, params.instanceId));

        return {
          joined: true,
          player: player,
        };
      } catch (error) {
        if (isPostgresUniqueViolation(error)) {
          return { joined: false };
        }
        throw error;
      }
    };

    if (existingTx) {
      return executeJoin(existingTx);
    }

    return this.db.transaction(async (tx) => executeJoin(tx));
  }

  async getLeaderboard(params: {
    instanceId: string;
    limit: number;
    cursor?: import('@/modules/instance/domain/ports').LeaderboardCursorPayload | null;
  }): Promise<{
    items: import('@/modules/instance/domain/ports').InstanceLeaderboardEntry[];
    hasNextPage: boolean;
  }> {
    // The leaderboard needs a windowed `row_number()` for ranking, but
    // Postgres forbids using a window function directly inside a `WHERE`
    // clause. Wrap the windowed projection in a CTE, then filter the
    // cursor pagination (`rowRank`, `instancePlayerId`) on the outer
    // query. `rowRank` is also cast to `int` so the wire shape matches
    // the DTO/contract (number), instead of the Drizzle/PG default
    // serialization as a string.
    const instanceAttemptIds = this.db
      .select({ attemptId: quizInstancePlayers.attemptId })
      .from(quizInstancePlayers)
      .where(
        and(
          eq(quizInstancePlayers.instanceId, params.instanceId),
          isNotNull(quizInstancePlayers.attemptId),
        ),
      );

    const answerCounts = this.db
      .select({
        attemptId: quizAttemptAnswers.attemptId,
        answeredCount: sql<number>`COUNT(*)::int`.as('answered_count'),
      })
      .from(quizAttemptAnswers)
      .where(inArray(quizAttemptAnswers.attemptId, instanceAttemptIds))
      .groupBy(quizAttemptAnswers.attemptId)
      .as('attempt_answer_counts');

    const ranked = this.db.$with('leaderboard_ranked').as(
      this.db
        .select({
          instancePlayerId: quizInstancePlayers.instancePlayerId,
          instanceId: quizInstancePlayers.instanceId,
          userId: quizInstancePlayers.userId,
          attemptId: quizInstancePlayers.attemptId,
          status: quizInstancePlayers.status,
          joinedAt: quizInstancePlayers.joinedAt,
          leftAt: quizInstancePlayers.leftAt,
          username: users.username,
          displayName: userProfiles.displayName,
          avatarUrl: userProfiles.avatarUrl,
          vipExpiresAt: users.vipExpiresAt,
          scorePercent: sql<number | null>`${quizAttempts.scorePercent}::double precision`.as(
            'score_percent',
          ),
          correctCount: quizAttempts.correctCount,
          answeredCount: sql<number>`COALESCE(${answerCounts.answeredCount}, 0)`.as(
            'answered_count',
          ),
          timeTakenMs: quizAttempts.timeTakenMs,
          rowRank: sql<number>`row_number() over (
            order by ${quizAttempts.scorePercent} desc nulls last,
                     ${quizAttempts.timeTakenMs} asc nulls last,
                     ${quizInstancePlayers.joinedAt} asc,
                     ${quizInstancePlayers.instancePlayerId} asc
          )::int`.as('row_rank'),
        })
        .from(quizInstancePlayers)
        .innerJoin(users, eq(quizInstancePlayers.userId, users.userId))
        .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
        .leftJoin(quizAttempts, eq(quizInstancePlayers.attemptId, quizAttempts.attemptId))
        .leftJoin(answerCounts, eq(quizInstancePlayers.attemptId, answerCounts.attemptId))
        .innerJoin(quizInstances, eq(quizInstancePlayers.instanceId, quizInstances.instanceId))
        .where(eq(quizInstancePlayers.instanceId, params.instanceId)),
    );

    const outerConditions = [eq(ranked.instanceId, params.instanceId)];
    if (params.cursor) {
      outerConditions.push(
        sql`(
          (${ranked.rowRank} > ${params.cursor.rank})
          OR (${ranked.rowRank} = ${params.cursor.rank} AND ${ranked.instancePlayerId} > ${params.cursor.instancePlayerId})
        )`,
      );
    }

    const rows = await this.db
      .with(ranked)
      .select({
        instancePlayerId: ranked.instancePlayerId,
        instanceId: ranked.instanceId,
        userId: ranked.userId,
        attemptId: ranked.attemptId,
        status: ranked.status,
        joinedAt: ranked.joinedAt,
        leftAt: ranked.leftAt,
        username: ranked.username,
        displayName: ranked.displayName,
        avatarUrl: ranked.avatarUrl,
        vipExpiresAt: ranked.vipExpiresAt,
        scorePercent: ranked.scorePercent,
        correctCount: ranked.correctCount,
        answeredCount: ranked.answeredCount,
        timeTakenMs: ranked.timeTakenMs,
        rowRank: ranked.rowRank,
      })
      .from(ranked)
      .where(and(...outerConditions))
      .orderBy(ranked.rowRank, ranked.instancePlayerId)
      .limit(params.limit + 1);

    const hasNextPage = rows.length > params.limit;
    if (hasNextPage) {
      rows.pop();
    }

    return {
      items: rows.map((row) => ({
        instancePlayerId: row.instancePlayerId,
        instanceId: row.instanceId,
        userId: row.userId,
        attemptId: row.attemptId,
        status: row.status,
        joinedAt: row.joinedAt,
        leftAt: row.leftAt,
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        isVip: isVipActiveAt(row.vipExpiresAt),
        scorePercent: row.scorePercent,
        correctCount: row.correctCount,
        answeredCount: row.answeredCount ?? 0,
        timeTakenMs: row.timeTakenMs,
        rank: row.rowRank,
      })),
      hasNextPage,
    };
  }

  async countPlayers(instanceId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: count() })
      .from(quizInstancePlayers)
      .where(
        and(
          eq(quizInstancePlayers.instanceId, instanceId),
          ne(quizInstancePlayers.status, 'disconnected'),
        ),
      );

    return row?.count ?? 0;
  }

  async linkAttemptToPlayer(params: {
    instanceId: string;
    userId: string;
    attemptId: string;
    status: (typeof quizInstancePlayerStatus.enumValues)[number];
  }): Promise<void> {
    await this.db
      .update(quizInstancePlayers)
      .set({
        attemptId: params.attemptId,
        status: params.status,
      })
      .where(
        and(
          eq(quizInstancePlayers.instanceId, params.instanceId),
          eq(quizInstancePlayers.userId, params.userId),
        ),
      );
  }

  async updatePlayerStatus(params: {
    instanceId: string;
    userId: string;
    status: (typeof quizInstancePlayerStatus.enumValues)[number];
  }): Promise<void> {
    const nowIso = new Date().toISOString();
    const updateData: Record<string, unknown> = { status: params.status };
    if (params.status === 'disconnected') {
      updateData.leftAt = nowIso;
    }

    await this.db
      .update(quizInstancePlayers)
      .set(updateData)
      .where(
        and(
          eq(quizInstancePlayers.instanceId, params.instanceId),
          eq(quizInstancePlayers.userId, params.userId),
        ),
      );

    if (params.status === 'disconnected') {
      await this.db
        .update(quizInstances)
        .set({ updatedAt: nowIso })
        .where(eq(quizInstances.instanceId, params.instanceId));
    }
  }

  async disconnectPlayersByInstance(instanceId: string): Promise<void> {
    const nowIso = new Date().toISOString();
    await this.db
      .update(quizInstancePlayers)
      .set({
        status: 'disconnected',
        leftAt: nowIso,
      })
      .where(
        and(
          eq(quizInstancePlayers.instanceId, instanceId),
          ne(quizInstancePlayers.status, 'disconnected'),
          ne(quizInstancePlayers.status, 'finished'),
        ),
      );
  }

  async getPlayerByUserAndInstance(params: {
    instanceId: string;
    userId: string;
  }): Promise<import('@/modules/instance/domain/ports').QuizInstancePlayerRow | null> {
    return this.getPlayer(params.instanceId, params.userId);
  }

  async getPlayerWithProfile(
    instanceId: string,
    userId: string,
  ): Promise<import('@/modules/instance/domain/ports').InstancePlayerWithProfile | null> {
    const [row] = await this.db
      .select({
        instancePlayerId: quizInstancePlayers.instancePlayerId,
        instanceId: quizInstancePlayers.instanceId,
        userId: quizInstancePlayers.userId,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        vipExpiresAt: users.vipExpiresAt,
        status: quizInstancePlayers.status,
        attemptId: quizInstancePlayers.attemptId,
        joinedAt: quizInstancePlayers.joinedAt,
      })
      .from(quizInstancePlayers)
      .innerJoin(users, eq(quizInstancePlayers.userId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(
        and(eq(quizInstancePlayers.instanceId, instanceId), eq(quizInstancePlayers.userId, userId)),
      )
      .limit(1);

    if (!row) return null;
    return {
      instancePlayerId: row.instancePlayerId,
      instanceId: row.instanceId,
      userId: row.userId,
      username: row.username,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      isVip: isVipActiveAt(row.vipExpiresAt),
      status: row.status,
      attemptId: row.attemptId,
      joinedAt: row.joinedAt,
    };
  }

  async listInstances(params: {
    limit: number;
    cursor?: import('@/modules/instance/domain/ports').InstanceCursorPayload | null;
    filters?: {
      status?: string;
      difficulty?: string;
      quizId?: string;
      creatorId?: string;
    };
  }): Promise<import('@/modules/instance/domain/ports').QuizInstanceListRow[]> {
    const conditions: ReturnType<typeof eq>[] = [];

    if (params.filters?.status) {
      conditions.push(
        eq(
          quizInstances.status,
          params.filters.status as 'open' | 'countdown' | 'running' | 'closed' | 'finished',
        ),
      );
    }
    if (params.filters?.difficulty) {
      conditions.push(eq(QUIZ_VERSION_COLUMNS.difficulty, params.filters.difficulty));
    }
    if (params.filters?.quizId) {
      conditions.push(eq(QUIZ_COLUMNS.quizId, params.filters.quizId));
    }
    if (params.filters?.creatorId) {
      conditions.push(eq(QUIZ_COLUMNS.creatorId, params.filters.creatorId));
    }
    if (params.cursor) {
      conditions.push(
        sql`(${quizInstances.createdAt}, ${quizInstances.instanceId}) < (${params.cursor.createdAt}, ${params.cursor.instanceId})`,
      );
    }

    const rows = await this.db
      .select({
        instanceId: quizInstances.instanceId,
        quizVersionId: quizInstances.quizVersionId,
        hostUserId: quizInstances.hostUserId,
        maxPlayers: quizInstances.maxPlayers,
        status: quizInstances.status,
        createdAt: quizInstances.createdAt,
        startedAt: quizInstances.startedAt,
        closedAt: quizInstances.closedAt,
        updatedAt: quizInstances.updatedAt,
        version: quizInstances.version,
        countdownStartedAt: quizInstances.countdownStartedAt,
        versionNumber: QUIZ_VERSION_COLUMNS.versionNumber,
        difficulty: QUIZ_VERSION_COLUMNS.difficulty,
        durationMs: QUIZ_VERSION_COLUMNS.durationMs,
        passingScorePercent: QUIZ_VERSION_COLUMNS.passingScorePercent,
        rewardXp: QUIZ_VERSION_COLUMNS.rewardXp,
        quizId: QUIZ_COLUMNS.quizId,
        quizTitle: QUIZ_COLUMNS.title,
        quizSlug: QUIZ_COLUMNS.slug,
        quizCreatorId: QUIZ_COLUMNS.creatorId,
        hostUsername: users.username,
        hostDisplayName: userProfiles.displayName,
        playerCount: sql<number>`(
          SELECT COUNT(*)::int
          FROM quiz_instance_players qip
          WHERE qip.instance_id = ${quizInstances.instanceId}
            AND qip.status <> 'disconnected'
        )`.as('player_count'),
      })
      .from(quizInstances)
      .innerJoin(
        quizVersions,
        eq(QUIZ_INSTANCE_COLUMNS.quizVersionId, QUIZ_VERSION_COLUMNS.quizVersionId),
      )
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .innerJoin(users, eq(QUIZ_INSTANCE_COLUMNS.hostUserId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(quizInstances.createdAt), desc(quizInstances.instanceId))
      .limit(params.limit + 1);

    return rows as unknown as Promise<
      import('@/modules/instance/domain/ports').QuizInstanceListRow[]
    >;
  }

  async listPlayersWithProfile(params: {
    instanceId: string;
    limit: number;
    cursor?: { joinedAt: string; instancePlayerId: string } | null;
  }): Promise<{
    items: import('@/modules/instance/domain/ports').InstancePlayerWithProfile[];
    hasNextPage: boolean;
  }> {
    const conditions = [
      eq(quizInstancePlayers.instanceId, params.instanceId),
      ne(quizInstancePlayers.status, 'disconnected'),
    ];

    if (params.cursor) {
      // Cursor = last `(joinedAt, instancePlayerId)` of the previous page.
      // Rows after the cursor: joinedAt > cursor.joinedAt, OR same joinedAt
      // but instancePlayerId > cursor.instancePlayerId. Matches the
      // leaderboard's tiebreaker plumbing so the players list is
      // deterministic across pages.
      conditions.push(
        sql`(${quizInstancePlayers.joinedAt}, ${quizInstancePlayers.instancePlayerId}) > (${params.cursor.joinedAt}, ${params.cursor.instancePlayerId})`,
      );
    }

    const rows = await this.db
      .select({
        instancePlayerId: quizInstancePlayers.instancePlayerId,
        instanceId: quizInstancePlayers.instanceId,
        userId: quizInstancePlayers.userId,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        vipExpiresAt: users.vipExpiresAt,
        status: quizInstancePlayers.status,
        attemptId: quizInstancePlayers.attemptId,
        joinedAt: quizInstancePlayers.joinedAt,
      })
      .from(quizInstancePlayers)
      .innerJoin(users, eq(quizInstancePlayers.userId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(and(...conditions))
      .orderBy(quizInstancePlayers.joinedAt, quizInstancePlayers.instancePlayerId)
      // Fetch one extra row to detect `hasNextPage` without a second round-trip.
      .limit(params.limit + 1);

    const hasNextPage = rows.length > params.limit;
    const sliced = hasNextPage ? rows.slice(0, params.limit) : rows;
    const items = sliced.map((row) => ({
      instancePlayerId: row.instancePlayerId,
      instanceId: row.instanceId,
      userId: row.userId,
      username: row.username,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      isVip: isVipActiveAt(row.vipExpiresAt),
      status: row.status,
      attemptId: row.attemptId,
      joinedAt: row.joinedAt,
    })) as import('@/modules/instance/domain/ports').InstancePlayerWithProfile[];

    return { items, hasNextPage };
  }

  async countInstancesHostedByUser(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: count() })
      .from(quizInstances)
      .where(eq(quizInstances.hostUserId, userId));

    return row?.count ?? 0;
  }

  async countFinishedInstancesByUser(userId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: count() })
      .from(quizInstancePlayers)
      .where(
        and(eq(quizInstancePlayers.userId, userId), eq(quizInstancePlayers.status, 'finished')),
      );

    return row?.count ?? 0;
  }

  async getAttemptContextInfo(
    attemptId: string,
  ): Promise<import('@/modules/instance/domain/ports').AttemptContextInfo | null> {
    const [row] = await this.db
      .select({
        contextType: quizAttempts.contextType,
        contextRefId: quizAttempts.contextRefId,
        userId: quizAttempts.userId,
        quizVersionId: quizAttempts.quizVersionId,
        status: quizAttempts.status,
      })
      .from(quizAttempts)
      .where(eq(quizAttempts.attemptId, attemptId))
      .limit(1);

    return row ?? null;
  }
}
