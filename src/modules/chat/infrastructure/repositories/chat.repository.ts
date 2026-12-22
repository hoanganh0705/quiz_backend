import { Inject, Injectable } from '@nestjs/common';

import { and, asc, desc, eq, ilike, inArray, ne, notInArray, or, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import {
  conversationParticipants,
  conversations,
  directMessageReactions,
  directMessages,
  userProfiles,
  users,
} from '@/core/database/schema';

import { escapeLikePattern } from '@/common/utils/sql.util';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  ChatRepositoryPort,
  ConversationRecord,
  ConversationWithPeerRow,
} from '../../domain/ports';
import type {
  ConversationCursorPayload,
  DirectMessageItem,
  DirectMessageReaction,
  MessageCursorPayload,
} from '../../domain/types';

@Injectable()
export class ChatRepository implements ChatRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findOrCreateConversation(
    participantAId: string,
    participantBId: string,
  ): Promise<ConversationRecord> {
    return this.db.transaction(async (tx) => {
      await tx
        .insert(conversations)
        .values({
          participantAId,
          participantBId,
        })
        .onConflictDoNothing({
          target: [conversations.participantAId, conversations.participantBId],
        });

      const [conv] = await tx
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.participantAId, participantAId),
            eq(conversations.participantBId, participantBId),
          ),
        )
        .limit(1);

      if (!conv) {
        throw new Error('Failed to load or create conversation');
      }

      await tx
        .insert(conversationParticipants)
        .values([
          { conversationId: conv.conversationId, userId: participantAId },
          { conversationId: conv.conversationId, userId: participantBId },
        ])
        .onConflictDoNothing({
          target: [conversationParticipants.conversationId, conversationParticipants.userId],
        });

      return conv;
    });
  }

  async findConversationById(conversationId: string): Promise<ConversationRecord | null> {
    const [row] = await this.db
      .select()
      .from(conversations)
      .where(eq(conversations.conversationId, conversationId))
      .limit(1);
    return row ?? null;
  }

  async findConversationWithPeerForUser(
    conversationId: string,
    userId: string,
  ): Promise<ConversationWithPeerRow | null> {
    const rows = await this.listConversationsForUser({
      userId,
      limit: 1,
      conversationId,
    });
    return rows[0] ?? null;
  }

  async listConversationsForUser(params: {
    userId: string;
    limit: number;
    cursor?: ConversationCursorPayload | null;
    search?: string;
    excludedPeerIds?: readonly string[];
    conversationId?: string;
  }): Promise<ConversationWithPeerRow[]> {
    const peerIdExpr = sql<string>`CASE WHEN ${conversations.participantAId} = ${params.userId} THEN ${conversations.participantBId} ELSE ${conversations.participantAId} END`;
    const sortAtExpr = sql<string>`COALESCE(${conversations.lastMessageAt}, ${conversations.createdAt})`;

    const conditions = [
      eq(conversationParticipants.userId, params.userId),
      or(
        eq(conversations.participantAId, params.userId),
        eq(conversations.participantBId, params.userId),
      ),
    ];

    if (params.conversationId) {
      conditions.push(eq(conversations.conversationId, params.conversationId));
    }

    if (params.excludedPeerIds && params.excludedPeerIds.length > 0) {
      conditions.push(notInArray(users.userId, [...params.excludedPeerIds]));
    }

    if (params.search) {
      const pattern = `%${escapeLikePattern(params.search)}%`;
      conditions.push(or(ilike(users.username, pattern), ilike(userProfiles.displayName, pattern)));
    }

    if (params.cursor) {
      conditions.push(
        or(
          sql`${sortAtExpr} < ${params.cursor.sortAt}`,
          and(
            sql`${sortAtExpr} = ${params.cursor.sortAt}`,
            sql`${conversations.conversationId} < ${params.cursor.conversationId}`,
          ),
        ),
      );
    }

    const rows = await this.db
      .select({
        conversationId: conversations.conversationId,
        participantAId: conversations.participantAId,
        participantBId: conversations.participantBId,
        lastMessageId: conversations.lastMessageId,
        lastMessagePreview: conversations.lastMessagePreview,
        lastMessageAt: conversations.lastMessageAt,
        unreadCount: conversationParticipants.unreadCount,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
        peerUserId: users.userId,
        peerUsername: users.username,
        peerDisplayName: userProfiles.displayName,
        peerAvatarUrl: userProfiles.avatarUrl,
        peerLastReadAt: sql<string | null>`(
          SELECT cp_peer.last_read_at
          FROM conversation_participants cp_peer
          WHERE cp_peer.conversation_id = ${conversations.conversationId}
            AND cp_peer.user_id <> ${params.userId}
          LIMIT 1
        )`,
      })
      .from(conversationParticipants)
      .innerJoin(
        conversations,
        eq(conversationParticipants.conversationId, conversations.conversationId),
      )
      .innerJoin(users, eq(users.userId, peerIdExpr))
      .leftJoin(userProfiles, eq(userProfiles.userId, users.userId))
      .where(and(...conditions))
      .orderBy(desc(sortAtExpr), desc(conversations.conversationId))
      .limit(params.limit + 1);

    return rows.map((row) => ({
      conversationId: row.conversationId,
      participantAId: row.participantAId,
      participantBId: row.participantBId,
      lastMessageId: row.lastMessageId,
      lastMessagePreview: row.lastMessagePreview,
      lastMessageAt: row.lastMessageAt,
      unreadCount: row.unreadCount,
      peerLastReadAt: row.peerLastReadAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      peer: {
        userId: row.peerUserId,
        username: row.peerUsername,
        displayName: row.peerDisplayName ?? null,
        avatarUrl: row.peerAvatarUrl ?? null,
      },
    }));
  }

  async listMessages(params: {
    conversationId: string;
    limit: number;
    cursor?: MessageCursorPayload | null;
  }): Promise<DirectMessageItem[]> {
    const conditions = [eq(directMessages.conversationId, params.conversationId)];

    if (params.cursor) {
      conditions.push(
        or(
          sql`${directMessages.createdAt} < ${params.cursor.createdAt}`,
          and(
            eq(directMessages.createdAt, params.cursor.createdAt),
            sql`${directMessages.messageId} < ${params.cursor.messageId}`,
          ),
        ) as ReturnType<typeof sql<unknown>>,
      );
    }

    const rows = await this.db
      .select({
        messageId: directMessages.messageId,
        conversationId: directMessages.conversationId,
        senderId: directMessages.senderId,
        clientMessageId: directMessages.clientMessageId,
        content: directMessages.content,
        deletedAt: directMessages.deletedAt,
        createdAt: directMessages.createdAt,
      })
      .from(directMessages)
      .where(and(...conditions))
      .orderBy(desc(directMessages.createdAt), desc(directMessages.messageId))
      .limit(params.limit + 1);

    if (rows.length === 0) {
      return [];
    }

    const messageIds = rows.map((row) => row.messageId);
    const reactionRows = await this.db
      .select({
        messageId: directMessageReactions.messageId,
        userId: directMessageReactions.userId,
        emoji: directMessageReactions.emoji,
        createdAt: directMessageReactions.createdAt,
      })
      .from(directMessageReactions)
      .where(inArray(directMessageReactions.messageId, messageIds))
      .orderBy(asc(directMessageReactions.createdAt));

    const reactionsByMessage = new Map<string, DirectMessageReaction[]>();
    for (const r of reactionRows) {
      const list = reactionsByMessage.get(r.messageId) ?? [];
      list.push({
        emoji: r.emoji,
        userId: r.userId,
        createdAt: r.createdAt,
      });
      reactionsByMessage.set(r.messageId, list);
    }

    return rows.map((row) => ({
      ...row,
      reactions: reactionsByMessage.get(row.messageId) ?? [],
    }));
  }

  async toggleMessageReaction(params: {
    messageId: string;
    userId: string;
    emoji: string;
  }): Promise<{ reactions: DirectMessageReaction[]; added: boolean }> {
    return this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(directMessageReactions)
        .where(
          and(
            eq(directMessageReactions.messageId, params.messageId),
            eq(directMessageReactions.userId, params.userId),
            eq(directMessageReactions.emoji, params.emoji),
          ),
        )
        .returning({ messageId: directMessageReactions.messageId });

      let added = false;
      if (deleted.length === 0) {
        await tx
          .insert(directMessageReactions)
          .values({
            messageId: params.messageId,
            userId: params.userId,
            emoji: params.emoji,
          })
          .onConflictDoNothing();
        added = true;
      }

      const reactions = await tx
        .select({
          emoji: directMessageReactions.emoji,
          userId: directMessageReactions.userId,
          createdAt: directMessageReactions.createdAt,
        })
        .from(directMessageReactions)
        .where(eq(directMessageReactions.messageId, params.messageId))
        .orderBy(asc(directMessageReactions.createdAt));

      return { reactions, added };
    });
  }

  async createMessage(params: {
    conversationId: string;
    senderId: string;
    recipientId: string;
    content: string;
    preview: string;
    clientMessageId?: string | null;
  }): Promise<{ message: DirectMessageItem; created: boolean }> {
    return this.db.transaction(async (tx) => {
      if (params.clientMessageId) {
        const [existing] = await tx
          .select({
            messageId: directMessages.messageId,
            conversationId: directMessages.conversationId,
            senderId: directMessages.senderId,
            clientMessageId: directMessages.clientMessageId,
            content: directMessages.content,
            deletedAt: directMessages.deletedAt,
            createdAt: directMessages.createdAt,
          })
          .from(directMessages)
          .where(
            and(
              eq(directMessages.conversationId, params.conversationId),
              eq(directMessages.senderId, params.senderId),
              eq(directMessages.clientMessageId, params.clientMessageId),
            ),
          )
          .limit(1);

        if (existing) {
          return { message: existing, created: false };
        }
      }

      const [inserted] = await tx
        .insert(directMessages)
        .values({
          conversationId: params.conversationId,
          senderId: params.senderId,
          clientMessageId: params.clientMessageId ?? null,
          content: params.content,
        })
        .onConflictDoNothing()
        .returning({
          messageId: directMessages.messageId,
          conversationId: directMessages.conversationId,
          senderId: directMessages.senderId,
          clientMessageId: directMessages.clientMessageId,
          content: directMessages.content,
          deletedAt: directMessages.deletedAt,
          createdAt: directMessages.createdAt,
        });

      if (!inserted && params.clientMessageId) {
        const [existing] = await tx
          .select({
            messageId: directMessages.messageId,
            conversationId: directMessages.conversationId,
            senderId: directMessages.senderId,
            clientMessageId: directMessages.clientMessageId,
            content: directMessages.content,
            deletedAt: directMessages.deletedAt,
            createdAt: directMessages.createdAt,
          })
          .from(directMessages)
          .where(
            and(
              eq(directMessages.conversationId, params.conversationId),
              eq(directMessages.senderId, params.senderId),
              eq(directMessages.clientMessageId, params.clientMessageId),
            ),
          )
          .limit(1);

        if (existing) {
          return { message: existing, created: false };
        }
      }

      if (!inserted) {
        throw new Error('createMessage: INSERT returned no row');
      }

      await tx
        .update(conversations)
        .set({
          lastMessageId: inserted.messageId,
          lastMessagePreview: params.preview,
          lastMessageAt: inserted.createdAt,
          updatedAt: inserted.createdAt,
        })
        .where(eq(conversations.conversationId, params.conversationId));

      await tx
        .update(conversationParticipants)
        .set({
          lastReadAt: inserted.createdAt,
          unreadCount: 0,
        })
        .where(
          and(
            eq(conversationParticipants.conversationId, params.conversationId),
            eq(conversationParticipants.userId, params.senderId),
          ),
        );

      await tx
        .update(conversationParticipants)
        .set({
          unreadCount: sql`${conversationParticipants.unreadCount} + 1`,
        })
        .where(
          and(
            eq(conversationParticipants.conversationId, params.conversationId),
            eq(conversationParticipants.userId, params.recipientId),
          ),
        );

      return { message: inserted, created: true };
    });
  }

  async markConversationRead(params: {
    conversationId: string;
    userId: string;
    readAtIso: string;
  }): Promise<{ readAt: string }> {
    await this.db
      .update(conversationParticipants)
      .set({
        lastReadAt: params.readAtIso,
        unreadCount: 0,
      })
      .where(
        and(
          eq(conversationParticipants.conversationId, params.conversationId),
          eq(conversationParticipants.userId, params.userId),
        ),
      );
    return { readAt: params.readAtIso };
  }

  async findMessageById(messageId: string): Promise<DirectMessageItem | null> {
    const [row] = await this.db
      .select({
        messageId: directMessages.messageId,
        conversationId: directMessages.conversationId,
        senderId: directMessages.senderId,
        clientMessageId: directMessages.clientMessageId,
        content: directMessages.content,
        deletedAt: directMessages.deletedAt,
        createdAt: directMessages.createdAt,
      })
      .from(directMessages)
      .where(eq(directMessages.messageId, messageId))
      .limit(1);
    return row ?? null;
  }

  async softDeleteMessage(params: {
    messageId: string;
    deletedAtIso: string;
  }): Promise<DirectMessageItem | null> {
    return this.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(directMessages)
        .set({
          deletedAt: params.deletedAtIso,
        })
        .where(eq(directMessages.messageId, params.messageId))
        .returning({
          messageId: directMessages.messageId,
          conversationId: directMessages.conversationId,
          senderId: directMessages.senderId,
          clientMessageId: directMessages.clientMessageId,
          content: directMessages.content,
          deletedAt: directMessages.deletedAt,
          createdAt: directMessages.createdAt,
        });

      if (updated) {
        await tx
          .update(conversations)
          .set({
            lastMessagePreview: 'Message deleted',
          })
          .where(
            and(
              eq(conversations.conversationId, updated.conversationId),
              eq(conversations.lastMessageId, updated.messageId),
            ),
          );
      }

      return updated ?? null;
    });
  }

  async getTotalUnreadCount(userId: string, excludedPeerIds?: readonly string[]): Promise<number> {
    const peerIdExpr = sql<string>`CASE WHEN ${conversations.participantAId} = ${userId} THEN ${conversations.participantBId} ELSE ${conversations.participantAId} END`;
    const conditions = [
      eq(conversationParticipants.userId, userId),
      ne(conversationParticipants.unreadCount, 0),
    ];

    if (excludedPeerIds && excludedPeerIds.length > 0) {
      conditions.push(
        sql`${peerIdExpr} NOT IN (${sql.join(
          excludedPeerIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      );
    }

    const [row] = await this.db
      .select({
        total: sql<number>`COALESCE(SUM(${conversationParticipants.unreadCount}), 0)::int`,
      })
      .from(conversationParticipants)
      .innerJoin(
        conversations,
        eq(conversationParticipants.conversationId, conversations.conversationId),
      )
      .where(and(...conditions));

    return row?.total ?? 0;
  }
}
