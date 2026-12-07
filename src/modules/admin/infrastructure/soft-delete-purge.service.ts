import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';

import { inArray, sql } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import {
  blockedUsers,
  categories,
  categoryFollows,
  commentRows,
  friendships,
  notifications,
  quizReviews,
  quizzes,
  tagFollows,
  tags,
  tournaments,
} from '@/core/database/schema';
import { MetricsRegistry } from '@/core/observability/metrics.registry';
import { acquireSchedulerLockOrRecordSkip } from '@/core/redis/scheduler-lock.helper';

import { CACHE_PROVIDER } from '@/common/ports/cache.provider';
import { REDIS_CIRCUIT_PORT } from '@/common/ports/redis-circuit.port';

import type { SQL } from 'drizzle-orm';
import type { DrizzleDB } from '@/core/database/database.module';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type { RedisCircuitPort } from '@/common/ports/redis-circuit.port';

const DEFAULT_RETENTION_DAYS = 30;
const MAX_RETENTION_DAYS = 365;
const MIN_RETENTION_DAYS = 1;

const SOFT_DELETE_PURGE_LOCK_KEY = 'admin:cron:soft_delete_purge';
const SOFT_DELETE_PURGE_LOCK_TTL_MS = 60 * 1000;
const SOFT_DELETE_PURGE_HEARTBEAT_MS = 20 * 1000;
const SOFT_DELETE_PURGE_JOB = 'admin-soft-delete-purge';
const SOFT_DELETE_PURGE_BATCH_LIMIT = 1000;

/**
 * Authoritative soft-delete retention policy covering all 13 soft-deletable
 * tables in `src/core/database/schema/`.
 *
 * - `purgeable`: ordered child-before-parent for FK safety.
 * - `retained`: intentionally excluded from hard purge (documented rationale).
 */
export const SOFT_DELETE_PURGE_POLICY = {
  purgeable: [
    'quiz_reviews',
    'comments',
    'notifications',
    'tournaments',
    'quizzes',
    'friendships',
    'blocked_users',
    'category_follows',
    'tag_follows',
    'categories',
    'tags',
  ] as const,
  retained: {
    users:
      'Referenced via ON DELETE RESTRICT by quiz_attempts, payment_orders, payment_refunds, and tournaments; retained for financial/audit integrity.',
    direct_messages:
      'Soft-deleted messages serve as "Message deleted" tombstones to preserve chat conversation continuity.',
  } as const,
} as const;

export type PurgeableTableName = (typeof SOFT_DELETE_PURGE_POLICY.purgeable)[number];

export interface PurgeResult {
  readonly table: PurgeableTableName;
  readonly deleted: number;
  readonly elapsedMs: number;
}

@Injectable()
export class SoftDeletePurgeService implements OnModuleDestroy {
  private isShuttingDown = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(CACHE_PROVIDER) private readonly cache: CacheProvider,
    @Inject(REDIS_CIRCUIT_PORT) private readonly redisCircuit: RedisCircuitPort,
    @Optional() private readonly metrics: MetricsRegistry | undefined,
    @InjectPinoLogger(SoftDeletePurgeService.name) private readonly logger: PinoLogger,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  @Cron('15 3 * * *')
  async nightlyPurge(): Promise<void> {
    if (this.isShuttingDown) return;

    const lockToken = await this.acquireLockOrSkip();
    if (lockToken === null) return;
    const heartbeat = setInterval(() => {
      this.cache
        .renewAdvisoryLock?.(SOFT_DELETE_PURGE_LOCK_KEY, lockToken, SOFT_DELETE_PURGE_LOCK_TTL_MS)
        .catch((err: unknown) =>
          this.logger.warn({
            event: 'soft_delete_purge_heartbeat_failed',
            error: err instanceof Error ? err.message : String(err),
          }),
        );
    }, SOFT_DELETE_PURGE_HEARTBEAT_MS);
    if (typeof heartbeat.unref === 'function') heartbeat.unref();

    try {
      const retentionDays = this.clampedRetentionDays();
      const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
      const cutoffIso = cutoff.toISOString();

      this.logger.info({
        event: 'soft_delete_purge_started',
        retentionDays,
        cutoff: cutoffIso,
      });

      await this.purgeMany(retentionDays, cutoff, cutoffIso);
    } finally {
      clearInterval(heartbeat);
      await this.cache.releaseAdvisoryLock(SOFT_DELETE_PURGE_LOCK_KEY, lockToken);
    }
  }

  async purgeOnce(retentionDays?: number): Promise<PurgeResult[]> {
    const days = retentionDays ?? this.clampedRetentionDays();
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const cutoffIso = cutoff.toISOString();
    this.logger.info({
      event: 'soft_delete_purge_manual_started',
      retentionDays: days,
      cutoff: cutoffIso,
    });
    const { results } = await this.purgeAllInto(cutoff);
    return results;
  }

  private async acquireLockOrSkip(): Promise<string | null> {
    const result = await acquireSchedulerLockOrRecordSkip({
      cache: this.cache,
      circuit: this.redisCircuit,
      metrics: this.metrics,
      lockKey: SOFT_DELETE_PURGE_LOCK_KEY,
      lockTtlMs: SOFT_DELETE_PURGE_LOCK_TTL_MS,
      job: SOFT_DELETE_PURGE_JOB,
    });
    if (result.acquired) return result.token;
    this.logger.debug({
      event: 'soft_delete_purge_skipped_lock_held',
      reason: result.reason,
    });
    return null;
  }

  private async purgeMany(retentionDays: number, cutoff: Date, cutoffIso: string): Promise<void> {
    const results = (await this.purgeAllInto(cutoff)).results;
    this.logger.info({
      event: 'soft_delete_purge_completed',
      retentionDays,
      cutoff: cutoffIso,
      totalDeleted: results.reduce((acc, r) => acc + r.deleted, 0),
      results,
    });
  }

  private async purgeAllInto(cutoff: Date): Promise<{ results: PurgeResult[] }> {
    const results: PurgeResult[] = [];

    for (const table of SOFT_DELETE_PURGE_POLICY.purgeable) {
      if (this.isShuttingDown) break;
      const start = Date.now();
      try {
        const deleted = await this.purgeTable(table, cutoff);
        results.push({ table, deleted, elapsedMs: Date.now() - start });
      } catch (err) {
        this.logger.error({
          event: 'soft_delete_purge_table_failed',
          table,
          message: err instanceof Error ? err.message : String(err),
        });
        results.push({ table, deleted: 0, elapsedMs: Date.now() - start });
      }
    }

    return { results };
  }

  private async purgeTable(table: PurgeableTableName, cutoff: Date): Promise<number> {
    const cutoffIso = cutoff.toISOString();
    let total = 0;
    for (;;) {
      if (this.isShuttingDown) break;
      const ids = await this.selectExpiredIds(table, cutoffIso, SOFT_DELETE_PURGE_BATCH_LIMIT);
      if (ids.length === 0) break;
      const deleted = await this.deleteByIds(table, ids);
      if (deleted === 0) break;
      total += deleted;
      if (ids.length < SOFT_DELETE_PURGE_BATCH_LIMIT) break;
    }
    return total;
  }

  private async selectExpiredIds(
    table: PurgeableTableName,
    cutoffIso: string,
    limit: number,
  ): Promise<string[]> {
    const sqlFragment = this.buildSelectIdsSql(table, cutoffIso, limit);
    const result = (await this.db.execute(sqlFragment)) as { rows?: Array<{ id: string }> };
    return (result.rows ?? []).map((r) => r.id);
  }

  private async deleteByIds(table: PurgeableTableName, ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    switch (table) {
      case 'quizzes':
        return this.db
          .delete(quizzes)
          .where(inArray(quizzes.quizId, ids))
          .then((r) => countRows(r));
      case 'quiz_reviews':
        return this.db
          .delete(quizReviews)
          .where(inArray(quizReviews.reviewId, ids))
          .then((r) => countRows(r));
      case 'comments':
        return this.db
          .delete(commentRows)
          .where(inArray(commentRows.commentId, ids))
          .then((r) => countRows(r));
      case 'notifications':
        return this.db
          .delete(notifications)
          .where(inArray(notifications.notificationId, ids))
          .then((r) => countRows(r));
      case 'tournaments':
        return this.db
          .delete(tournaments)
          .where(inArray(tournaments.tournamentId, ids))
          .then((r) => countRows(r));
      case 'friendships':
        return this.db
          .delete(friendships)
          .where(inArray(friendships.friendshipId, ids))
          .then((r) => countRows(r));
      case 'blocked_users':
        return this.db
          .delete(blockedUsers)
          .where(inArray(blockedUsers.blockId, ids))
          .then((r) => countRows(r));
      case 'category_follows':
        return this.db
          .delete(categoryFollows)
          .where(inArray(categoryFollows.followId, ids))
          .then((r) => countRows(r));
      case 'tag_follows':
        return this.db
          .delete(tagFollows)
          .where(inArray(tagFollows.followId, ids))
          .then((r) => countRows(r));
      case 'categories':
        return this.db
          .delete(categories)
          .where(inArray(categories.categoryId, ids))
          .then((r) => countRows(r));
      case 'tags':
        return this.db
          .delete(tags)
          .where(inArray(tags.tagId, ids))
          .then((r) => countRows(r));
    }
  }

  private buildSelectIdsSql(table: PurgeableTableName, cutoffIso: string, limit: number): SQL {
    switch (table) {
      case 'quizzes':
        return this.expiredIdsSql('quizzes', 'quiz_id', 'deleted_at', cutoffIso, limit);
      case 'quiz_reviews':
        return this.expiredIdsSql('quiz_reviews', 'review_id', 'deleted_at', cutoffIso, limit);
      case 'comments':
        return this.expiredIdsSql('comments', 'comment_id', 'deleted_at', cutoffIso, limit);
      case 'notifications':
        return this.expiredIdsSql(
          'notifications',
          'notification_id',
          'deleted_at',
          cutoffIso,
          limit,
        );
      case 'tournaments':
        return this.expiredIdsSql('tournaments', 'tournament_id', 'deleted_at', cutoffIso, limit);
      case 'friendships':
        return this.expiredIdsSql('friendships', 'friendship_id', 'deleted_at', cutoffIso, limit);
      case 'blocked_users':
        return this.expiredIdsSql('blocked_users', 'block_id', 'deleted_at', cutoffIso, limit);
      case 'category_follows':
        return this.expiredIdsSql('category_follows', 'follow_id', 'deleted_at', cutoffIso, limit);
      case 'tag_follows':
        return this.expiredIdsSql('tag_follows', 'follow_id', 'deleted_at', cutoffIso, limit);
      case 'categories':
        return this.expiredIdsSql('categories', 'category_id', 'deleted_at', cutoffIso, limit);
      case 'tags':
        return this.expiredIdsSql('tags', 'tag_id', 'deleted_at', cutoffIso, limit);
    }
  }

  private expiredIdsSql(
    tableName: string,
    pkColumn: string,
    deletedAtColumn: string,
    cutoffIso: string,
    limit: number,
  ): SQL {
    return sql`
      SELECT ${sql.raw(pkColumn)} AS id
      FROM ${sql.raw(tableName)}
      WHERE ${sql.raw(deletedAtColumn)} IS NOT NULL
        AND ${sql.raw(deletedAtColumn)} < ${cutoffIso}
      ORDER BY ${sql.raw(deletedAtColumn)} ASC
      LIMIT ${limit}
    `;
  }

  private clampedRetentionDays(): number {
    const configured = this.configService?.get<number>('SOFT_DELETE_RETENTION_DAYS');
    const raw =
      configured !== undefined
        ? Number(configured)
        : Number(process.env.SOFT_DELETE_RETENTION_DAYS);
    if (!Number.isInteger(raw) || raw <= 0) {
      return DEFAULT_RETENTION_DAYS;
    }
    return Math.min(Math.max(raw, MIN_RETENTION_DAYS), MAX_RETENTION_DAYS);
  }
}

function countRows(result: unknown): number {
  if (typeof result === 'number') {
    return result;
  }
  if (Array.isArray(result)) {
    return result.length;
  }
  if (result && typeof result === 'object') {
    const r = result as { rowCount?: unknown; count?: unknown };
    if (typeof r.rowCount === 'number') {
      return r.rowCount;
    }
    if (typeof r.count === 'number') {
      return r.count;
    }
  }
  return 0;
}
