import { relations } from 'drizzle-orm';
import { commentRows, commentVotes, commentReports } from './schema';
import { users } from '../auth/schema';
import { quizzes } from '../quiz/schema';

export const commentRowsRelations = relations(commentRows, ({ one, many }) => ({
  author: one(users, {
    fields: [commentRows.authorId],
    references: [users.userId],
  }),
  quiz: one(quizzes, {
    fields: [commentRows.quizId],
    references: [quizzes.quizId],
  }),
  // Self-referential parent/reply tree.
  parentComment: one(commentRows, {
    fields: [commentRows.parentCommentId],
    references: [commentRows.commentId],
    relationName: 'commentParent',
  }),
  replies: many(commentRows, {
    relationName: 'commentParent',
  }),

  votes: many(commentVotes, { relationName: 'commentVotes' }),
  reports: many(commentReports, { relationName: 'commentReports' }),
}));

export const commentVotesRelations = relations(commentVotes, ({ one }) => ({
  user: one(users, {
    fields: [commentVotes.userId],
    references: [users.userId],
  }),
  comment: one(commentRows, {
    fields: [commentVotes.commentId],
    references: [commentRows.commentId],
    relationName: 'commentVotes',
  }),
}));

export const commentReportsRelations = relations(commentReports, ({ one }) => ({
  reporter: one(users, {
    fields: [commentReports.reporterId],
    references: [users.userId],
  }),
  comment: one(commentRows, {
    fields: [commentReports.commentId],
    references: [commentRows.commentId],
    relationName: 'commentReports',
  }),
}));
