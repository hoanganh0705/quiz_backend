import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  commentRows,
  commentReports,
  commentVotes,
  userProfiles,
  users,
} from '@/core/database/schema';
import {
  commentAuthorForView,
  multiReplyScan,
  paginatedCommentScan,
  reportScan,
  topLevelCommentScan,
} from './comment.repository.scans';
import {
  type CommentRepositoryPort,
  type Db,
  type ListCommentsParamsForPort,
} from '../../domain/ports/comment-repository.port';
import { MAX_REPLIES_PER_COMMENT } from '../../domain/constants';
import { CommentForbiddenError, CommentNotFoundError } from '../../domain/errors';
import type {
  AuthorView,
  CommentView,
  CommentWithRepliesView,
  ListMyCommentsParams,
  ListReportsParams,
  MyCommentView,
  ReportView,
  ReviewReportParams,
  VoteValue,
} from '../../domain/types';
import { and, eq, inArray, sql, count } from 'drizzle-orm';
import { notDeleted } from '@/common/database/soft-delete.helper';

import { isVipActiveAt } from '@/modules/vip/vip.constants';

@Injectable()
export class CommentRepository implements CommentRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  // ─── Comments ─────────────────────────────────────────────────────────────

  async createComment(
    params: Parameters<CommentRepositoryPort['createComment']>[0],
    tx?: Db,
  ): Promise<CommentView> {
    const client = this.asDrizzle(tx);
    const [comment] = await client
      .insert(commentRows)
      .values({
        quizId: params.quizId,
        authorId: params.authorId,
        parentCommentId: params.parentCommentId ?? null,
        body: params.body,
      })
      .returning();

    if (!comment) {
      throw new Error('Comment insert returned no rows');
    }

    const author = await this.getAuthorById(comment.authorId, tx);
    return commentAuthorForView({ row: comment, author });
  }

  async getCommentById(commentId: string): Promise<CommentView | null> {
    const [row] = await this.db
      .select({
        id: commentRows.commentId,
        quizId: commentRows.quizId,
        authorId: commentRows.authorId,
        parentCommentId: commentRows.parentCommentId,
        body: commentRows.body,
        isHidden: commentRows.isHidden,
        hiddenById: commentRows.hiddenById,
        hiddenAt: commentRows.hiddenAt,
        votesCount: commentRows.votesCount,
        upvotesCount: commentRows.upvotesCount,
        downvotesCount: commentRows.downvotesCount,
        repliesCount: commentRows.repliesCount,
        createdAt: commentRows.createdAt,
        updatedAt: commentRows.updatedAt,
        deletedAt: commentRows.deletedAt,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        vipExpiresAt: users.vipExpiresAt,
      })
      .from(commentRows)
      .leftJoin(users, eq(commentRows.authorId, users.userId))
      .leftJoin(userProfiles, eq(commentRows.authorId, userProfiles.userId))
      .where(and(eq(commentRows.commentId, commentId), notDeleted(commentRows.deletedAt)))
      .limit(1);

    if (!row) return null;
    return {
      id: row.id,
      quizId: row.quizId,
      authorId: row.authorId,
      author: {
        userId: row.authorId,
        username: row.username ?? '',
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        isVip: isVipActiveAt(row.vipExpiresAt),
      },
      parentCommentId: row.parentCommentId,
      body: row.body,
      isHidden: row.isHidden,
      hiddenById: row.hiddenById,
      hiddenAt: row.hiddenAt,
      votesCount: row.votesCount,
      upvotesCount: row.upvotesCount,
      downvotesCount: row.downvotesCount,
      repliesCount: row.repliesCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    };
  }

  async getCommentByIdForUpdate(commentId: string, tx: Db): Promise<CommentView | null> {
    const client = this.asDrizzle(tx);
    const [row] = await client
      .select({
        id: commentRows.commentId,
        quizId: commentRows.quizId,
        authorId: commentRows.authorId,
        parentCommentId: commentRows.parentCommentId,
        body: commentRows.body,
        isHidden: commentRows.isHidden,
        hiddenById: commentRows.hiddenById,
        hiddenAt: commentRows.hiddenAt,
        votesCount: commentRows.votesCount,
        upvotesCount: commentRows.upvotesCount,
        downvotesCount: commentRows.downvotesCount,
        repliesCount: commentRows.repliesCount,
        createdAt: commentRows.createdAt,
        updatedAt: commentRows.updatedAt,
        deletedAt: commentRows.deletedAt,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        vipExpiresAt: users.vipExpiresAt,
      })
      .from(commentRows)
      .leftJoin(users, eq(commentRows.authorId, users.userId))
      .leftJoin(userProfiles, eq(commentRows.authorId, userProfiles.userId))
      .where(eq(commentRows.commentId, commentId))
      .for('update', { of: commentRows })
      .limit(1);

    if (!row) return null;
    return {
      id: row.id,
      quizId: row.quizId,
      authorId: row.authorId,
      author: {
        userId: row.authorId,
        username: row.username ?? '',
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
        isVip: isVipActiveAt(row.vipExpiresAt),
      },
      parentCommentId: row.parentCommentId,
      body: row.body,
      isHidden: row.isHidden,
      hiddenById: row.hiddenById,
      hiddenAt: row.hiddenAt,
      votesCount: row.votesCount,
      upvotesCount: row.upvotesCount,
      downvotesCount: row.downvotesCount,
      repliesCount: row.repliesCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      deletedAt: row.deletedAt,
    };
  }

  async listComments(params: ListCommentsParamsForPort): Promise<CommentWithRepliesView[]> {
    const limit = params.limit ?? 20;
    const scanCursor = params.cursor
      ? { createdAt: params.cursor.createdAt, id: params.cursor.commentId }
      : null;
    const { items: topLevel, hasNextPage } = await topLevelCommentScan(this.db, {
      quizId: params.quizId,
      limit,
      cursor: scanCursor,
      parentId: params.parentId ?? null,
    });

    const trimmedTopLevel = hasNextPage ? topLevel.slice(0, limit) : topLevel;
    if (trimmedTopLevel.length === 0) return [];

    const topLevelIds = trimmedTopLevel.map((c) => c.id);

    const [repliesResult, topLevelVotes] = await Promise.all([
      params.parentId
        ? Promise.resolve([])
        : multiReplyScan(this.db, topLevelIds, MAX_REPLIES_PER_COMMENT),
      params.viewerId
        ? this.db
            .select({
              commentId: commentVotes.commentId,
              value: commentVotes.value,
            })
            .from(commentVotes)
            .where(
              and(
                eq(commentVotes.userId, params.viewerId),
                inArray(commentVotes.commentId, topLevelIds),
              ),
            )
        : Promise.resolve([]),
    ]);

    const repliesByParent = new Map<string, CommentView[]>();
    for (const reply of repliesResult) {
      const parentId = reply.parentCommentId;
      if (parentId === null) continue;
      if (!repliesByParent.has(parentId)) repliesByParent.set(parentId, []);
      repliesByParent.get(parentId)!.push(reply);
    }

    const userVotes = new Map<string, VoteValue>();
    for (const v of topLevelVotes) {
      userVotes.set(v.commentId, v.value);
    }

    return trimmedTopLevel.map((comment) => ({
      ...comment,
      replies: repliesByParent.get(comment.id) ?? [],
      userVote: userVotes.get(comment.id) ?? null,
    }));
  }

  async listMyComments(params: ListMyCommentsParams): Promise<MyCommentView[]> {
    return paginatedCommentScan(this.db, {
      userId: params.userId,
      limit: params.limit ?? 20,
      cursor: params.cursor,
    });
  }

  async editComment(
    params: import('../../domain/types').EditCommentParams,
    tx?: Db,
  ): Promise<CommentView> {
    const client = this.asDrizzle(tx);
    const where = [
      eq(commentRows.commentId, params.commentId),
      eq(commentRows.authorId, params.authorId),
      notDeleted(commentRows.deletedAt),
    ];
    if (params.expectedUpdatedAt !== undefined) {
      where.push(eq(commentRows.updatedAt, params.expectedUpdatedAt));
    }

    const [updated] = await client
      .update(commentRows)
      .set({ body: params.body, updatedAt: new Date().toISOString() })
      .where(and(...where))
      .returning();

    if (!updated) {
      const exists = await client
        .select({ authorId: commentRows.authorId })
        .from(commentRows)
        .where(and(eq(commentRows.commentId, params.commentId), notDeleted(commentRows.deletedAt)))
        .limit(1);
      if (exists.length === 0) {
        throw new CommentNotFoundError(params.commentId);
      }
      throw new CommentForbiddenError();
    }
    const author = await this.getAuthorById(updated.authorId);
    return commentAuthorForView({ row: updated, author });
  }

  async softDeleteComment(
    params: { commentId: string; authorId: string },
    tx?: Db,
  ): Promise<{ deleted: boolean; deletedAt: string | null }> {
    const client = this.asDrizzle(tx);
    const now = new Date().toISOString();
    const [row] = await client
      .update(commentRows)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(eq(commentRows.commentId, params.commentId), eq(commentRows.authorId, params.authorId)),
      )
      .returning({ deletedAt: commentRows.deletedAt });

    return { deleted: row !== undefined, deletedAt: row?.deletedAt ?? null };
  }

  async setHiddenState(
    params: { commentId: string; hidden: boolean; moderatorId: string },
    tx?: Db,
  ): Promise<void> {
    const client = this.asDrizzle(tx);
    const now = new Date().toISOString();
    await client
      .update(commentRows)
      .set({
        isHidden: params.hidden,
        hiddenById: params.hidden ? params.moderatorId : null,
        hiddenAt: params.hidden ? now : null,
        updatedAt: now,
      })
      .where(eq(commentRows.commentId, params.commentId));
  }

  // ─── Counters ─────────────────────────────────────────────────────────────

  async incrementVoteCount(
    commentId: string,
    deltaUpvotes: number,
    deltaDownvotes: number,
    tx: Db,
  ): Promise<{
    votesCount: number;
    upvotesCount: number;
    downvotesCount: number;
  }> {
    const client = this.asDrizzle(tx);
    const now = new Date().toISOString();
    const netDelta = deltaUpvotes - deltaDownvotes;
    const [row] = await client
      .update(commentRows)
      .set({
        upvotesCount: sql`GREATEST(0, ${commentRows.upvotesCount} + ${deltaUpvotes})`,
        downvotesCount: sql`GREATEST(0, ${commentRows.downvotesCount} + ${deltaDownvotes})`,
        votesCount: sql`${commentRows.votesCount} + ${netDelta}`,
        updatedAt: now,
      })
      .where(eq(commentRows.commentId, commentId))
      .returning({
        votesCount: commentRows.votesCount,
        upvotesCount: commentRows.upvotesCount,
        downvotesCount: commentRows.downvotesCount,
      });

    return {
      votesCount: row?.votesCount ?? 0,
      upvotesCount: row?.upvotesCount ?? 0,
      downvotesCount: row?.downvotesCount ?? 0,
    };
  }

  async incrementRepliesCount(commentId: string, delta: number, tx: Db): Promise<void> {
    const client = this.asDrizzle(tx);
    await client
      .update(commentRows)
      .set({
        repliesCount: sql`GREATEST(0, ${commentRows.repliesCount} + ${delta})`,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(commentRows.commentId, commentId));
  }

  async countReplies(parentCommentId: string, tx?: Db): Promise<number> {
    const client = this.asDrizzle(tx);
    const [result] = await client
      .select({ count: count() })
      .from(commentRows)
      .where(
        and(eq(commentRows.parentCommentId, parentCommentId), notDeleted(commentRows.deletedAt)),
      );
    return result?.count ?? 0;
  }

  // ─── Votes ────────────────────────────────────────────────────────────────

  async upsertVote(
    params: { userId: string; commentId: string; value: VoteValue },
    tx: Db,
  ): Promise<void> {
    const client = this.asDrizzle(tx);
    await client
      .insert(commentVotes)
      .values({
        userId: params.userId,
        commentId: params.commentId,
        value: params.value,
      })
      .onConflictDoUpdate({
        target: [commentVotes.userId, commentVotes.commentId],
        set: { value: params.value, updatedAt: new Date().toISOString() },
      });
  }

  async removeVote(params: { userId: string; commentId: string }, tx: Db): Promise<void> {
    const client = this.asDrizzle(tx);
    await client
      .delete(commentVotes)
      .where(
        and(eq(commentVotes.userId, params.userId), eq(commentVotes.commentId, params.commentId)),
      );
  }

  async getUserVoteForComment(
    userId: string,
    commentId: string,
    tx?: Db,
  ): Promise<VoteValue | null> {
    const client = this.asDrizzle(tx);
    const [row] = await client
      .select({ value: commentVotes.value })
      .from(commentVotes)
      .where(and(eq(commentVotes.userId, userId), eq(commentVotes.commentId, commentId)))
      .limit(1);
    return row?.value ?? null;
  }

  // ─── Reports ──────────────────────────────────────────────────────────────

  async createReport(
    params: Parameters<CommentRepositoryPort['createReport']>[0],
  ): Promise<ReportView> {
    const [report] = await this.db
      .insert(commentReports)
      .values({
        reporterId: params.reporterId,
        commentId: params.commentId,
        reason: params.reason,
        details: params.details,
      })
      .returning({
        reportId: commentReports.reportId,
        reporterId: commentReports.reporterId,
        commentId: commentReports.commentId,
        reason: commentReports.reason,
        details: commentReports.details,
        status: commentReports.status,
        reviewedByUserId: commentReports.reviewedByUserId,
        reviewedAt: commentReports.reviewedAt,
        actionTaken: commentReports.actionTaken,
        createdAt: commentReports.createdAt,
        updatedAt: commentReports.updatedAt,
      });
    return report;
  }

  async listReports(params: ListReportsParams): Promise<ReportView[]> {
    const { items } = await reportScan(this.db, params);
    return items;
  }

  async reviewReport(params: ReviewReportParams, tx?: Db): Promise<ReportView> {
    const client = this.asDrizzle(tx);
    const [updated] = await client
      .update(commentReports)
      .set({
        status: params.status,
        reviewedByUserId: params.reviewerId,
        reviewedAt: new Date().toISOString(),
        actionTaken: params.actionTaken,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(commentReports.reportId, params.reportId))
      .returning({
        reportId: commentReports.reportId,
        reporterId: commentReports.reporterId,
        commentId: commentReports.commentId,
        reason: commentReports.reason,
        details: commentReports.details,
        status: commentReports.status,
        reviewedByUserId: commentReports.reviewedByUserId,
        reviewedAt: commentReports.reviewedAt,
        actionTaken: commentReports.actionTaken,
        createdAt: commentReports.createdAt,
        updatedAt: commentReports.updatedAt,
      });

    if (!updated) {
      throw new Error('Report not found');
    }
    return updated;
  }

  async getReportByIdForUpdate(reportId: string, tx: Db): Promise<ReportView | null> {
    const client = this.asDrizzle(tx);
    const [row] = await client
      .select({
        reportId: commentReports.reportId,
        reporterId: commentReports.reporterId,
        commentId: commentReports.commentId,
        reason: commentReports.reason,
        details: commentReports.details,
        status: commentReports.status,
        reviewedByUserId: commentReports.reviewedByUserId,
        reviewedAt: commentReports.reviewedAt,
        actionTaken: commentReports.actionTaken,
        createdAt: commentReports.createdAt,
        updatedAt: commentReports.updatedAt,
      })
      .from(commentReports)
      .where(eq(commentReports.reportId, reportId))
      .for('update')
      .limit(1);
    return row ?? null;
  }

  // ─── Counter reconciler ──────────────────────────────────────────────────

  async reconcileCounters(): Promise<{ comments: number; replies: number }> {
    const result = await this.db.transaction(async (tx) => {
      const repliesResult = await tx.execute(sql`
        UPDATE comments AS c
        SET replies_count = actual.cnt,
            updated_at    = NOW()
        FROM (
          SELECT p.comment_id,
                 COALESCE(COUNT(r.comment_id), 0)::int AS cnt
          FROM comments AS p
          LEFT JOIN comments AS r
            ON r.parent_comment_id = p.comment_id
           AND r.deleted_at IS NULL
          WHERE p.deleted_at IS NULL
            AND p.parent_comment_id IS NULL
          GROUP BY p.comment_id
        ) AS actual
        WHERE c.comment_id = actual.comment_id
          AND c.replies_count IS DISTINCT FROM actual.cnt
        RETURNING 1
      `);

      const votesResult = await tx.execute(sql`
        UPDATE comments AS c
        SET upvotes_count   = actual.upvotes,
            downvotes_count = actual.downvotes,
            votes_count     = actual.upvotes - actual.downvotes,
            updated_at      = NOW()
        FROM (
          SELECT p.comment_id,
                 COALESCE(COUNT(*) FILTER (WHERE v.value = 'upvote'), 0)::int   AS upvotes,
                 COALESCE(COUNT(*) FILTER (WHERE v.value = 'downvote'), 0)::int AS downvotes
          FROM comments AS p
          LEFT JOIN comment_votes AS v
            ON v.comment_id = p.comment_id
          WHERE p.deleted_at IS NULL
          GROUP BY p.comment_id
        ) AS actual
        WHERE c.comment_id = actual.comment_id
          AND (
            c.upvotes_count IS DISTINCT FROM actual.upvotes
            OR c.downvotes_count IS DISTINCT FROM actual.downvotes
            OR c.votes_count IS DISTINCT FROM (actual.upvotes - actual.downvotes)
          )
        RETURNING 1
      `);

      const repliesRows = (repliesResult as unknown as { rows?: { length?: number } }).rows;
      const votesRows = (votesResult as unknown as { rows?: { length?: number } }).rows;
      const replies = typeof repliesRows?.length === 'number' ? repliesRows.length : 0;
      const comments = typeof votesRows?.length === 'number' ? votesRows.length : 0;

      return {
        comments,
        replies,
      };
    });

    return result;
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────

  async getAuthorForComment(commentId: string, tx?: Db): Promise<AuthorView | null> {
    const client = this.asDrizzle(tx);
    const [row] = await client
      .select({
        authorId: commentRows.authorId,
      })
      .from(commentRows)
      .where(eq(commentRows.commentId, commentId))
      .limit(1);

    if (!row) return null;
    return this.getAuthorById(row.authorId, tx);
  }

  async transactionally<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => fn(this.brand(tx)));
  }

  // ─── Private helpers ─────────────────────────────────────────────────────

  /**
   * Resolve an author by id via the `users` + `userProfiles` join.
   * Returns a placeholder `AuthorView` (empty username) if the user
   * is missing — this is a defensive fallback and should never occur
   * because `author_id` is set by the service against a user the
   * service already verified exists.
   */
  private async getAuthorById(userId: string, tx?: Db): Promise<AuthorView> {
    const client = this.asDrizzle(tx);
    const [row] = await client
      .select({
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        vipExpiresAt: users.vipExpiresAt,
      })
      .from(users)
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    return {
      userId,
      username: row?.username ?? '',
      displayName: row?.displayName ?? null,
      avatarUrl: row?.avatarUrl ?? null,
      isVip: isVipActiveAt(row?.vipExpiresAt),
    };
  }

  /**
   * Cast the opaque `Db` brand to the concrete Drizzle type. The
   * column-level types are bridged by the schema file; the value
   * at runtime is always a Drizzle transaction or the root DB.
   */
  private asDrizzle(tx: Db | undefined): DrizzleDB {
    if (tx === undefined) return this.db;
    return tx as unknown as DrizzleDB;
  }

  /**
   * Wrap a Drizzle transaction in the opaque `Db` brand so the
   * caller can pass it back to repository write methods.
   */
  private brand(tx: unknown): Db {
    return tx as Db;
  }
}

// max-replies limit is exported so the historical `MAX_REPLIES_PER_COMMENT`
// re-export in the service file keeps compiling. The value lives in
// `domain/constants.ts` and is the canonical source.
export { MAX_REPLIES_PER_COMMENT } from '../../domain/constants';
