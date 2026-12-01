import { relations } from 'drizzle-orm/relations';
import { friendships, blockedUsers } from './schema';
import { users } from '../auth/schema';

// =============================================================================
// Social Domain Relations
//
// Relations for: friendships, blockedUsers
// =============================================================================

export const friendshipsRelations = relations(friendships, ({ one }) => ({
  requester: one(users, {
    fields: [friendships.requesterId],
    references: [users.userId],
    relationName: 'friendshipRequester',
  }),
  addressee: one(users, {
    fields: [friendships.addresseeId],
    references: [users.userId],
    relationName: 'friendshipAddressee',
  }),
}));

export const blockedUsersRelations = relations(blockedUsers, ({ one }) => ({
  blocker: one(users, {
    fields: [blockedUsers.blockerId],
    references: [users.userId],
    relationName: 'blocker',
  }),
  blocked: one(users, {
    fields: [blockedUsers.blockedId],
    references: [users.userId],
    relationName: 'blocked',
  }),
}));
