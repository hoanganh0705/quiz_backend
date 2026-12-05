import { eq } from 'drizzle-orm';
import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import {
  commentReportStatus,
  commentReports,
  commentRows,
  commentVoteValue,
  commentVotes,
} from '@/core/database/schema';

type CommentVoteValue = (typeof commentVoteValue.enumValues)[number];
type CommentReportStatus = (typeof commentReportStatus.enumValues)[number];

type CommentVoteSeed = {
  userUsername: string;
  commentId: string;
  value: CommentVoteValue;
};

type CommentReportSeed = {
  reporterUsername: string;
  commentId: string;
  reason: string;
  status?: CommentReportStatus;
  reviewedByUsername?: string;
};

type CommentSeed = {
  commentId: string;
  quizSlug: string;
  authorUsername: string;
  body: string;
  parentCommentId: string | null;
  repliesCount: number;
  votesCount: number;
  upvotesCount: number;
  downvotesCount: number;
  isHidden?: boolean;
  votes: CommentVoteSeed[];
  reports: CommentReportSeed[];
};

const COMMENT_SEEDS: readonly CommentSeed[] = [
  {
    commentId: '11111111-1111-7111-8111-111111111112',
    quizSlug: 'javascript-fundamentals',
    authorUsername: 'content_author',
    body: 'It is a long-standing JavaScript bug from the earliest implementation. You still see it today for compatibility reasons, so the practical takeaway is to avoid using `typeof` alone when you need to detect `null`.',
    parentCommentId: null,
    repliesCount: 1,
    votesCount: 1,
    upvotesCount: 1,
    downvotesCount: 0,
    votes: [
      {
        userUsername: 'learner_user',
        commentId: '11111111-1111-7111-8111-111111111112',
        value: 'upvote',
      },
    ],
    reports: [],
  },
  {
    commentId: '11111111-1111-7111-8111-111111111113',
    quizSlug: 'javascript-fundamentals',
    authorUsername: 'power_user',
    body: 'A safer check is `value === null`, and for arrays use `Array.isArray(value)` instead of relying on `typeof`.',
    parentCommentId: '11111111-1111-7111-8111-111111111112',
    repliesCount: 0,
    votesCount: 0,
    upvotesCount: 0,
    downvotesCount: 0,
    votes: [],
    reports: [],
  },
  {
    commentId: '22222222-2222-7222-8222-222222222223',
    quizSlug: 'system-design-v2',
    authorUsername: 'content_author',
    body: 'A reverse proxy sits in front of servers and can provide caching, TLS termination, and routing. Load balancing is one capability it may provide, but not every reverse proxy setup is primarily about balancing traffic.',
    parentCommentId: null,
    repliesCount: 0,
    votesCount: 1,
    upvotesCount: 1,
    downvotesCount: 0,
    votes: [
      {
        userUsername: 'learner_user',
        commentId: '22222222-2222-7222-8222-222222222223',
        value: 'upvote',
      },
    ],
    reports: [
      {
        reporterUsername: 'power_user',
        commentId: '22222222-2222-7222-8222-222222222223',
        reason: 'spam',
        status: 'dismissed',
        reviewedByUsername: 'community_moderator',
      },
    ],
  },
];

export const createCommentDomain = (): SeedDomain => ({
  domain: 'comments',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    let commentsInserted = 0;
    let commentsSkipped = 0;
    let votesInserted = 0;
    let votesSkipped = 0;
    let reportsInserted = 0;
    let reportsSkipped = 0;

    for (const seed of COMMENT_SEEDS) {
      const quizId = await lookup.quizIdBySlug(seed.quizSlug);
      if (!quizId) {
        logger.warn(
          `Comment seed: quiz "${seed.quizSlug}" not found, skipping comment "${seed.commentId}"`,
        );
        commentsSkipped += 1;
        continue;
      }

      const authorId = await lookup.userIdByUsername(seed.authorUsername);

      const [existing] = await tx
        .select({ commentId: commentRows.commentId })
        .from(commentRows)
        .where(eq(commentRows.commentId, seed.commentId))
        .limit(1);

      if (existing) {
        commentsSkipped += 1;
      } else {
        await tx.insert(commentRows).values({
          commentId: seed.commentId,
          quizId,
          authorId,
          parentCommentId: seed.parentCommentId,
          body: seed.body,
          isHidden: seed.isHidden ?? false,
          repliesCount: seed.repliesCount,
          votesCount: seed.votesCount,
          upvotesCount: seed.upvotesCount,
          downvotesCount: seed.downvotesCount,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        });
        commentsInserted += 1;
        logger.info(
          `Comment seeded: "${seed.commentId.slice(0, 8)}…" on quiz "${seed.quizSlug}" (author=${seed.authorUsername})`,
        );
      }

      recorder.record({
        kind: 'Comments',
        id: seed.commentId,
        fields: {
          commentId: seed.commentId,
          quizSlug: seed.quizSlug,
          author: seed.authorUsername,
          parentCommentId: seed.parentCommentId ?? '',
          body: seed.body.length > 80 ? seed.body.slice(0, 80) + '...' : seed.body,
          repliesCount: String(seed.repliesCount),
          votesCount: String(seed.votesCount),
        },
        details: {
          commentId: seed.commentId,
          quizId,
          authorId,
          authorUsername: seed.authorUsername,
          parentCommentId: seed.parentCommentId,
          body: seed.body,
          repliesCount: seed.repliesCount,
          votesCount: seed.votesCount,
          upvotesCount: seed.upvotesCount,
          downvotesCount: seed.downvotesCount,
          isHidden: seed.isHidden ?? false,
        },
      });

      for (const vote of seed.votes) {
        const userId = await lookup.userIdByUsername(vote.userUsername);
        const inserted = await tx
          .insert(commentVotes)
          .values({
            userId,
            commentId: vote.commentId,
            value: vote.value,
            createdAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          })
          .onConflictDoNothing()
          .returning({ voteId: commentVotes.voteId });

        if (inserted.length > 0) {
          votesInserted += inserted.length;
        } else {
          votesSkipped += 1;
        }
      }

      for (const report of seed.reports) {
        const reporterId = await lookup.userIdByUsername(report.reporterUsername);
        const reviewedByUserId = report.reviewedByUsername
          ? await lookup.userIdByUsername(report.reviewedByUsername)
          : null;

        const inserted = await tx
          .insert(commentReports)
          .values({
            reporterId,
            commentId: report.commentId,
            reason: report.reason,
            status: report.status ?? 'open',
            reviewedByUserId,
            reviewedAt: report.status && report.status !== 'open' ? ctx.nowIso : null,
            actionTaken: report.status === 'actioned',
            createdAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          })
          .onConflictDoNothing()
          .returning({ reportId: commentReports.reportId });

        if (inserted.length > 0) {
          reportsInserted += inserted.length;
        } else {
          reportsSkipped += 1;
        }
      }
    }

    return [
      { domain: 'comments', inserted: commentsInserted, updated: 0, skipped: commentsSkipped },
      { domain: 'comment_votes', inserted: votesInserted, updated: 0, skipped: votesSkipped },
      { domain: 'comment_reports', inserted: reportsInserted, updated: 0, skipped: reportsSkipped },
    ];
  },
});
