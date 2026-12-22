import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { users } from '../auth/schema';

// =============================================================================
// Chat Domain Schema
//
// Tables: conversations, conversationParticipants, directMessages
// 1-on-1 friend direct messaging with canonical participant ordering
// (participant_a_id < participant_b_id) so each friend pair has at most one
// conversation row.
// =============================================================================

export const conversations = pgTable(
  'conversations',
  {
    conversationId: uuid('conversation_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    participantAId: uuid('participant_a_id').notNull(),
    participantBId: uuid('participant_b_id').notNull(),
    lastMessageId: uuid('last_message_id'),
    lastMessagePreview: text('last_message_preview'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_conversations_participant_b').using(
      'btree',
      table.participantBId.asc().nullsLast().op('uuid_ops'),
    ),
    index('idx_conversations_last_message_at').using(
      'btree',
      table.lastMessageAt.desc().nullsLast().op('timestamptz_ops'),
      table.conversationId.desc().nullsLast().op('uuid_ops'),
    ),
    uniqueIndex('uq_conversations_participant_pair').on(
      table.participantAId.asc().nullsLast().op('uuid_ops'),
      table.participantBId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.participantAId],
      foreignColumns: [users.userId],
      name: 'conversations_participant_a_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.participantBId],
      foreignColumns: [users.userId],
      name: 'conversations_participant_b_id_fkey',
    }).onDelete('cascade'),
    check('conversations_canonical_pair', sql`participant_a_id < participant_b_id`),
  ],
);

export const conversationParticipants = pgTable(
  'conversation_participants',
  {
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    lastReadAt: timestamp('last_read_at', { withTimezone: true, mode: 'string' }),
    unreadCount: integer('unread_count').default(0).notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.conversationId, table.userId],
      name: 'conversation_participants_pkey',
    }),
    index('idx_conversation_participants_user_unread').using(
      'btree',
      table.userId.asc().nullsLast().op('uuid_ops'),
      table.unreadCount.desc().nullsLast().op('int4_ops'),
    ),
    foreignKey({
      columns: [table.conversationId],
      foreignColumns: [conversations.conversationId],
      name: 'conversation_participants_conversation_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.userId],
      name: 'conversation_participants_user_id_fkey',
    }).onDelete('cascade'),
    check('conversation_participants_unread_non_negative', sql`unread_count >= 0`),
  ],
);

export const directMessages = pgTable(
  'direct_messages',
  {
    messageId: uuid('message_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    conversationId: uuid('conversation_id').notNull(),
    senderId: uuid('sender_id').notNull(),
    clientMessageId: uuid('client_message_id'),
    content: text('content').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_direct_messages_conv_created').using(
      'btree',
      table.conversationId.asc().nullsLast().op('uuid_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
      table.messageId.desc().nullsLast().op('uuid_ops'),
    ),
    index('idx_direct_messages_sender').using(
      'btree',
      table.senderId.asc().nullsLast().op('uuid_ops'),
    ),
    uniqueIndex('uq_direct_messages_client_id')
      .on(
        table.conversationId.asc().nullsLast().op('uuid_ops'),
        table.senderId.asc().nullsLast().op('uuid_ops'),
        table.clientMessageId.asc().nullsLast().op('uuid_ops'),
      )
      .where(sql`client_message_id IS NOT NULL`),
    foreignKey({
      columns: [table.conversationId],
      foreignColumns: [conversations.conversationId],
      name: 'direct_messages_conversation_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.senderId],
      foreignColumns: [users.userId],
      name: 'direct_messages_sender_id_fkey',
    }).onDelete('cascade'),
  ],
);

export const directMessageReactions = pgTable(
  'direct_message_reactions',
  {
    messageId: uuid('message_id').notNull(),
    userId: uuid('user_id').notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.messageId, table.userId, table.emoji],
      name: 'direct_message_reactions_pkey',
    }),
    index('idx_direct_message_reactions_message').using(
      'btree',
      table.messageId.asc().nullsLast().op('uuid_ops'),
    ),
    foreignKey({
      columns: [table.messageId],
      foreignColumns: [directMessages.messageId],
      name: 'direct_message_reactions_message_id_fkey',
    }).onDelete('cascade'),
    foreignKey({
      columns: [table.userId],
      foreignColumns: [users.userId],
      name: 'direct_message_reactions_user_id_fkey',
    }).onDelete('cascade'),
  ],
);
