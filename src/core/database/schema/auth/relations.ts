import { relations } from 'drizzle-orm/relations';

import { users, userSessions, oauthAccounts } from './schema';
import {
  userBadges,
  userRanking,
  rankHistory,
  quizzes,
  quizVersions,
  quizAttempts,
  quizReviews,
  bookmarkCollections,
  quizInstances,
  quizInstancePlayers,
  userProfiles,
  userProfileSettings,
  userActivityEvents,
  friendships,
  blockedUsers,
  commentRows,
  commentVotes,
  commentReports,
  notifications,
  notificationPreferences,
  categoryFollows,
  vipEntitlements,
} from '..';

export const usersRelations = relations(users, ({ many, one }) => ({
  // Achievement domain
  userBadges: many(userBadges),
  // Ranking domain
  userRanking: one(userRanking),
  rankHistories: many(rankHistory),
  // Quiz domain
  quizzes: many(quizzes),
  quizVersions: many(quizVersions),
  quizAttempts: many(quizAttempts),
  quizReviews: many(quizReviews),
  bookmarkCollections: many(bookmarkCollections),
  quizInstances: many(quizInstances),
  quizInstancePlayers: many(quizInstancePlayers),
  // Auth domain (self)
  userSessions: many(userSessions),
  oauthAccounts: many(oauthAccounts),
  // User domain
  userProfile: one(userProfiles),
  userProfileSettings: one(userProfileSettings),
  activityEvents: many(userActivityEvents),
  // Social domain
  sentFriendRequests: many(friendships, { relationName: 'friendshipRequester' }),
  receivedFriendRequests: many(friendships, { relationName: 'friendshipAddressee' }),
  blockedUsers: many(blockedUsers, { relationName: 'blocker' }),
  blockedByUsers: many(blockedUsers, { relationName: 'blocked' }),
  commentRows: many(commentRows),
  commentVotes: many(commentVotes),
  commentReports: many(commentReports),
  // Notification domain
  notifications: many(notifications),
  notificationPreferences: one(notificationPreferences),
  // Taxonomy domain
  categoryFollows: many(categoryFollows),
  // VIP domain
  vipEntitlements: many(vipEntitlements),
}));

export const userSessionsRelations = relations(userSessions, ({ one }) => ({
  user: one(users, {
    fields: [userSessions.userId],
    references: [users.userId],
  }),
}));

export const oauthAccountsRelations = relations(oauthAccounts, ({ one }) => ({
  user: one(users, {
    fields: [oauthAccounts.userId],
    references: [users.userId],
  }),
}));
