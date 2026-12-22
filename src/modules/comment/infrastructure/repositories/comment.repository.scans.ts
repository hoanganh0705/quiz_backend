/**
 * Drizzle scan helpers for the comment repository.
 *
 * Each helper wraps a single SQL query against the comment schema
 * and returns a plain domain shape. The repository composes them
 * into the public methods; the helpers do not know about the
 * repository port.
 *
 * Why isolated: the per-comment author join is duplicated across
 * every read path, and the cursor + filter conditions overlap. A
 * single source of truth here makes the SQL auditable in one place.
 */

import { and, desc, eq, inArray, isNull, sql, asc, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '@/core/database/database.module';
import { commentRows, commentReports, quizzes, userProfiles, users } from '@/core/database/schema';
import { isVipActiveAt } from '@/modules/vip/vip.constants';
import type {
  AuthorView,
  CommentCursor,
  CommentView,
  ListMyCommentsParams,
  ReportCursor,
  ReportStatus,
  ReportView,
} from '../../domain/types';

type CommentRow = typeof commentRows.$inferSelect;

const commentScanSelection = {
  commentId: commentRows.commentId,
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
} as const;

const commentReportScanSelection = {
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
} as const;

// ─── Author join (single-row) ───────────────────────────────────────────────

async function joinAuthorById(db: DrizzleDB, userId: string): Promise<AuthorView | null> {
  const [row] = await db
    .select({
      username: users.username,
      displayName: userProfiles.displayName,
      avatarUrl: userProfiles.avatarUrl,
      vipExpiresAt: users.vipExpiresAt,
    })
    .from(users)
    .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
    .where(eq(users.userId, userId))
    .limit(1);

  if (!row) return null;
  return {
    userId,
    username: row.username,
    displayName: row.displayName,
    avatarUrl: row.avatarUrl,
    isVip: isVipActiveAt(row.vipExpiresAt),
  };
}

/**
 * Same join, fan-out across many comment rows in one round-trip.
 * Returns a `Map<commentId, AuthorView>` keyed by the comment's
 * `authorId` (callers should pre-group the comments by `authorId`
 * to use the lookup; the map is keyed by userId for fan-out reads).
 */
async function joinAuthorsByIds(
  db: DrizzleDB,
  userIds: string[],
): Promise<Map<string, AuthorView>> {
  if (userIds.length === 0) return new Map();
  const rows = await db
    .select({
      userId: users.userId,
      username: users.username,
      displayName: userProfiles.displayName,
      avatarUrl: userProfiles.avatarUrl,
      vipExpiresAt: users.vipExpiresAt,
    })
    .from(users)
    .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
    .where(inArray(users.userId, userIds));

  const map = new Map<string, AuthorView>();
  for (const row of rows) {
    map.set(row.userId, {
      userId: row.userId,
      username: row.username,
      displayName: row.displayName,
      avatarUrl: row.avatarUrl,
      isVip: isVipActiveAt(row.vipExpiresAt),
    });
  }
  return map;
}

// ─── Row → Comment view ─────────────────────────────────────────────────────

interface CommentAuthorForViewInput {
  row: CommentRow;
  author: AuthorView;
}

/**
 * Convert a raw `comments` row + pre-joined author into
 * a `CommentView`. The field projection mirrors the column shape in
 * `core/database/schema/comment/schema.ts` (`commentId` → `id`,
 * `isHidden` → `isHidden`).
 */
export function commentAuthorForView(input: CommentAuthorForViewInput): CommentView {
  const { row, author } = input;
  return {
    id: row.commentId,
    quizId: row.quizId,
    authorId: row.authorId,
    author,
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

type ScanCommentRow = {
  commentId: string;
  quizId: string;
  authorId: string;
  parentCommentId: string | null;
  body: string;
  isHidden: boolean;
  hiddenById: string | null;
  hiddenAt: string | null;
  votesCount: number;
  upvotesCount: number;
  downvotesCount: number;
  repliesCount: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

interface ScanCommentAuthorForViewInput {
  row: ScanCommentRow;
  author: AuthorView;
}

function scanCommentAuthorForView(input: ScanCommentAuthorForViewInput): CommentView {
  const { row, author } = input;
  return commentAuthorForView({ row: row, author });
}

async function rowToCommentView(db: DrizzleDB, row: CommentRow): Promise<CommentView> {
  const author = await joinAuthorById(db, row.authorId);
  if (!author) {
    return commentAuthorForView({
      row,
      author: { userId: row.authorId, username: '', displayName: null, avatarUrl: null },
    });
  }
  return commentAuthorForView({ row, author });
}

// ─── Cursor pagination primitive ────────────────────────────────────────────

/**
 * `(createdAt desc, id desc)` cursor condition. Appended to
 * the `WHERE` clause. The caller's `cursor` is the last seen
 * `(createdAt, id)` pair.
 */
function cursorDesc(cursor: CommentCursor | null | undefined) {
  if (!cursor) return undefined;
  return sql`(
    ${commentRows.createdAt} < ${cursor.createdAt}
    OR (
      ${commentRows.createdAt} = ${cursor.createdAt}
      AND ${commentRows.commentId} < ${cursor.id}
    )
  )`;
}

// ─── Top-level comment scan ─────────────────────────────────────────────────

export interface TopLevelScanOptions {
  quizId: string;
  limit: number;
  cursor?: CommentCursor | null;
  parentId?: string | null;
}

/**
 * Scan the per-quiz top-level comment feed (or replies for a specific
 * `parentId` when provided). Returns one extra row beyond `limit` so
 * the caller can detect `hasNextPage`.
 *
 * Uses the two-level index
 * `idx_comments_quiz_parent_created` to satisfy the
 * filter + sort in a single index scan.
 */
export async function topLevelCommentScan(
  db: DrizzleDB,
  options: TopLevelScanOptions,
): Promise<{ items: CommentView[]; hasNextPage: boolean }> {
  const cursorCondition = cursorDesc(options.cursor);
  const parentCondition = options.parentId
    ? eq(commentRows.parentCommentId, options.parentId)
    : isNull(commentRows.parentCommentId);
  const rows = await db
    .select(commentScanSelection)
    .from(commentRows)
    .where(
      and(
        eq(commentRows.quizId, options.quizId),
        parentCondition,
        isNull(commentRows.deletedAt),
        cursorCondition,
      ),
    )
    .orderBy(desc(commentRows.createdAt), desc(commentRows.commentId))
    .limit(options.limit + 1);

  const hasNextPage = rows.length > options.limit;
  const trimmed = hasNextPage ? rows.slice(0, options.limit) : rows;
  const authorIds = [...new Set(trimmed.map((r) => r.authorId))];
  const authorMap = await joinAuthorsByIds(db, authorIds);

  const items = trimmed.map((row) =>
    scanCommentAuthorForView({
      row,
      author: authorMap.get(row.authorId) ?? {
        userId: row.authorId,
        username: '',
        displayName: null,
        avatarUrl: null,
      },
    }),
  );

  return { items, hasNextPage };
}

// ─── Reply scan ─────────────────────────────────────────────────────────────

/**
 * Fetch all replies for a batch of top-level comment ids in one
 * round-trip. The DB filter is `parent_comment_id IN (…)`. Per-parent
 * truncation is applied at the application layer (the legacy
 * per-parent limit pre-dates the two-level rule; the comment module
 * drops the per-parent truncation after the `MAX_REPLIES_PER_COMMENT`
 * cap is enforced at the write path, but the read path still
 * truncates to keep wire payloads bounded).
 */
export async function multiReplyScan(
  db: DrizzleDB,
  topLevelIds: string[],
  limitPerParent: number,
): Promise<CommentView[]> {
  if (topLevelIds.length === 0) return [];

  const rows = await db
    .select(commentScanSelection)
    .from(commentRows)
    .where(and(inArray(commentRows.parentCommentId, topLevelIds), isNull(commentRows.deletedAt)))
    .orderBy(asc(commentRows.createdAt))
    .limit(topLevelIds.length * limitPerParent);

  if (rows.length === 0) return [];

  const result: CommentView[] = [];
  const countByParent = new Map<string, number>();
  const authorIds = new Set<string>();

  for (const row of rows) {
    const parentId = row.parentCommentId ?? null;
    if (parentId === null) continue;
    const count = countByParent.get(parentId) ?? 0;
    if (count >= limitPerParent) continue;
    countByParent.set(parentId, count + 1);
    authorIds.add(row.authorId);
  }

  const authorMap = await joinAuthorsByIds(db, [...authorIds]);

  for (const row of rows) {
    const parentId = row.parentCommentId ?? null;
    if (parentId === null) continue;
    const consumed = countByParent.get(parentId) ?? 0;
    if (consumed <= 0) continue;
    result.push(
      scanCommentAuthorForView({
        row,
        author: authorMap.get(row.authorId) ?? {
          userId: row.authorId,
          username: '',
          displayName: null,
          avatarUrl: null,
        },
      }),
    );
    countByParent.set(parentId, consumed - 1);
  }

  return result;
}

// ─── My-activity scan ───────────────────────────────────────────────────────

/**
 * "My comments" feed: the caller's comments (visible + hidden, joined
 * to the parent comment for the `quizTitle` summary). Cursor is
 * `(createdAt desc, commentId desc)`.
 */
export async function paginatedCommentScan(
  db: DrizzleDB,
  params: ListMyCommentsParams & { limit: number },
): Promise<import('../../domain/types').MyCommentView[]> {
  const limit = params.limit;
  const cursorCondition = cursorDesc(params.cursor);

  const rows = await db
    .select({
      commentId: commentRows.commentId,
      quizId: commentRows.quizId,
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      quizTitle: quizzes.title,
      body: commentRows.body,
      votesCount: commentRows.votesCount,
      repliesCount: commentRows.repliesCount,
      createdAt: commentRows.createdAt,
      updatedAt: commentRows.updatedAt,
    })
    .from(commentRows)
    .leftJoin(quizzes, eq(commentRows.quizId, quizzes.quizId))
    .where(
      and(eq(commentRows.authorId, params.userId), isNull(commentRows.deletedAt), cursorCondition),
    )
    .orderBy(desc(commentRows.createdAt), desc(commentRows.commentId))
    .limit(limit + 1);

  const hasNextPage = rows.length > limit;
  const trimmed = hasNextPage ? rows.slice(0, limit) : rows;

  return trimmed.map((row) => ({
    commentId: row.commentId,
    quizId: row.quizId,
    quizTitle: row.quizTitle ?? '',
    body: row.body,
    votesCount: row.votesCount,
    repliesCount: row.repliesCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

// ─── Report scan ────────────────────────────────────────────────────────────

export interface ReportScanOptions {
  status?: ReportStatus | undefined;
  limit?: number;
  cursor?: ReportCursor | null;
}

export async function reportScan(
  db: DrizzleDB,
  options: ReportScanOptions,
): Promise<{
  items: ReportView[];
  hasNextPage: boolean;
}> {
  const limit = options.limit ?? 20;
  const conditions: SQL[] = [];
  if (options.status) {
    conditions.push(eq(commentReports.status, options.status));
  }
  if (options.cursor) {
    conditions.push(
      sql`(
        ${commentReports.createdAt} < ${options.cursor.createdAt}
        OR (
          ${commentReports.createdAt} = ${options.cursor.createdAt}
          AND ${commentReports.reportId} < ${options.cursor.id}
        )
      )`,
    );
  }

  const rows = await db
    .select(commentReportScanSelection)
    .from(commentReports)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(commentReports.createdAt), desc(commentReports.reportId))
    .limit(limit + 1);

  const hasNextPage = rows.length > limit;
  const trimmed = hasNextPage ? rows.slice(0, limit) : rows;

  return { items: trimmed as unknown as ReportView[], hasNextPage };
}

// `rowToCommentView` is reserved for the per-single-row read path
// used by the `SELECT … FOR UPDATE` variants. It is currently
// inlined by the repository; re-exported here so future callers
// can access the same row-shape conversion.
export { rowToCommentView };

// Re-exports for tools that load these helpers standalone.
export { joinAuthorById, joinAuthorsByIds };
