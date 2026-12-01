import { relations } from 'drizzle-orm/relations';

import { users } from '../auth/schema';

import { conversationParticipants, conversations, directMessages } from './schema';

export const conversationsRelations = relations(conversations, ({ many, one }) => ({
  participantA: one(users, {
    fields: [conversations.participantAId],
    references: [users.userId],
    relationName: 'conversationParticipantA',
  }),
  participantB: one(users, {
    fields: [conversations.participantBId],
    references: [users.userId],
    relationName: 'conversationParticipantB',
  }),
  participants: many(conversationParticipants),
  messages: many(directMessages),
}));

export const conversationParticipantsRelations = relations(
  conversationParticipants,
  ({ one }) => ({
    conversation: one(conversations, {
      fields: [conversationParticipants.conversationId],
      references: [conversations.conversationId],
    }),
    user: one(users, {
      fields: [conversationParticipants.userId],
      references: [users.userId],
    }),
  }),
);

export const directMessagesRelations = relations(directMessages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [directMessages.conversationId],
    references: [conversations.conversationId],
  }),
  sender: one(users, {
    fields: [directMessages.senderId],
    references: [users.userId],
  }),
}));
