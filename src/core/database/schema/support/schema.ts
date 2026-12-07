import { sql } from 'drizzle-orm';
import { index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const supportTickets = pgTable(
  'support_tickets',
  {
    ticketId: uuid('ticket_id')
      .default(sql`uuidv7()`)
      .primaryKey()
      .notNull(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    subject: text('subject').notNull(),
    category: text('category').notNull(),
    message: text('message').notNull(),
    attachmentUrl: text('attachment_url'),
    status: text('status').default('open').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('idx_support_tickets_status_created_at').using(
      'btree',
      table.status.asc().nullsLast().op('text_ops'),
      table.createdAt.desc().nullsLast().op('timestamptz_ops'),
    ),
    index('idx_support_tickets_email').using('btree', table.email.asc().nullsLast().op('text_ops')),
  ],
);
