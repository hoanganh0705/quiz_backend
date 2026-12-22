import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import { friendships, users, userProfiles, blockedUsers } from '@/core/database/schema';
import type {
  FriendshipExecutor,
  FriendshipRepositoryPort,
} from '../../domain/ports/friendship-ports';
import type {
  Friendship,
  FriendRequest,
  Friend,
  PaginatedMutualFriendsResult,
  RespondToFriendRequestParams,
} from '../../domain/types/social.types';
import { eq, and, or, sql, desc, count, lte, aliasedTable } from 'drizzle-orm';
import { notDeleted } from '@/common/database/soft-delete.helper';
import { sliceWithCursor, encodeUsernameCursor } from './social-cursor.util';
import { decodeBase64JsonCursor } from '@/common/utils/cursor.util';

@Injectable()
export class FriendshipRepository implements FriendshipRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship> {
    const [friendship] = await this.db
      .insert(friendships)
      .values({
        requesterId,
        addresseeId,
        status: 'pending',
      })
      .returning();

    return friendship;
  }

  async createFriendRequestFull(
    requesterId: string,
    addresseeId: string,
  ): Promise<{
    friendship: Friendship;
    friendRequest: FriendRequest;
    requesterUsername: string;
    addresseeUsername: string;
  }> {
    return this.db.transaction(async (tx) => {
      const now = new Date().toISOString();
      await tx
        .update(friendships)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            eq(friendships.requesterId, requesterId),
            eq(friendships.addresseeId, addresseeId),
            eq(friendships.status, 'rejected'),
            notDeleted(friendships.deletedAt),
          ),
        );

      const [friendship] = await tx
        .insert(friendships)
        .values({
          requesterId,
          addresseeId,
          status: 'pending',
        })
        .returning();

      const rows = await tx
        .select({
          friendshipId: friendships.friendshipId,
          requesterId: friendships.requesterId,
          addresseeId: friendships.addresseeId,
          requesterUsername: users.username,
          requesterDisplayName: userProfiles.displayName,
          requesterAvatarUrl: userProfiles.avatarUrl,
          createdAt: friendships.createdAt,
        })
        .from(friendships)
        .innerJoin(users, eq(users.userId, friendships.requesterId))
        .leftJoin(userProfiles, eq(userProfiles.userId, friendships.requesterId))
        .where(
          and(
            eq(friendships.requesterId, requesterId),
            eq(friendships.addresseeId, addresseeId),
            eq(friendships.status, 'pending'),
            notDeleted(friendships.deletedAt),
          ),
        )
        .orderBy(desc(friendships.createdAt))
        .limit(1);

      const addresseeRows = await tx
        .select({
          username: users.username,
          displayName: userProfiles.displayName,
          avatarUrl: userProfiles.avatarUrl,
        })
        .from(users)
        .leftJoin(userProfiles, eq(userProfiles.userId, users.userId))
        .where(eq(users.userId, addresseeId))
        .limit(1);

      const addressee = addresseeRows[0];
      const friendRequest: FriendRequest = {
        ...rows[0],
        ...(addressee
          ? {
              addresseeUsername: addressee.username,
              addresseeDisplayName: addressee.displayName,
              addresseeAvatarUrl: addressee.avatarUrl,
            }
          : {}),
      };

      return {
        friendship: friendship,
        friendRequest,
        requesterUsername: rows[0]?.requesterUsername ?? '',
        addresseeUsername: addressee?.username ?? '',
      };
    });
  }

  async createFriendRequestWithJoin(
    requesterId: string,
    addresseeId: string,
  ): Promise<FriendRequest> {
    const rows = await this.db
      .select({
        friendshipId: friendships.friendshipId,
        requesterId: friendships.requesterId,
        addresseeId: friendships.addresseeId,
        requesterUsername: users.username,
        requesterDisplayName: userProfiles.displayName,
        requesterAvatarUrl: userProfiles.avatarUrl,
        createdAt: friendships.createdAt,
      })
      .from(friendships)
      .innerJoin(users, eq(users.userId, friendships.requesterId))
      .leftJoin(userProfiles, eq(userProfiles.userId, friendships.requesterId))
      .where(
        and(
          eq(friendships.requesterId, requesterId),
          eq(friendships.addresseeId, addresseeId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .orderBy(desc(friendships.createdAt))
      .limit(1);

    return rows[0];
  }

  async getFriendRequest(friendshipId: string): Promise<Friendship | null> {
    const [friendship] = await this.db
      .select()
      .from(friendships)
      .where(eq(friendships.friendshipId, friendshipId));

    return friendship ?? null;
  }

  async getPendingRequests(addresseeId: string): Promise<FriendRequest[]> {
    const rows = await this.db
      .select({
        friendshipId: friendships.friendshipId,
        requesterId: friendships.requesterId,
        addresseeId: friendships.addresseeId,
        createdAt: friendships.createdAt,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
      })
      .from(friendships)
      .innerJoin(users, eq(friendships.requesterId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(
        and(
          eq(friendships.addresseeId, addresseeId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .orderBy(desc(friendships.createdAt));

    return rows.map((r) => ({
      friendshipId: r.friendshipId,
      requesterId: r.requesterId,
      addresseeId: r.addresseeId,
      requesterUsername: r.username,
      requesterDisplayName: r.displayName,
      requesterAvatarUrl: r.avatarUrl,
      createdAt: r.createdAt,
    }));
  }

  async getMostRecentPendingFriendshipId(
    requesterId: string,
    addresseeId: string,
  ): Promise<string> {
    const [row] = await this.db
      .select({ friendshipId: friendships.friendshipId })
      .from(friendships)
      .where(
        and(
          eq(friendships.requesterId, requesterId),
          eq(friendships.addresseeId, addresseeId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .orderBy(desc(friendships.createdAt))
      .limit(1);

    if (!row) {
      throw new Error(
        `getMostRecentPendingFriendshipId: no pending request from ${requesterId} to ${addresseeId}`,
      );
    }
    return row.friendshipId;
  }

  async getSentRequests(requesterId: string): Promise<FriendRequest[]> {
    const rows = await this.db
      .select({
        friendshipId: friendships.friendshipId,
        requesterId: friendships.requesterId,
        addresseeId: friendships.addresseeId,
        createdAt: friendships.createdAt,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
      })
      .from(friendships)
      // The Sent list is "requests I sent to someone" — the row we
      // want to show is the addressee (recipient). Join on
      // `addresseeId` so `username`/`displayName`/`avatarUrl`
      // resolve to the recipient's identity, not the current user.
      // Mirrors `getPendingRequests` which joins on `requesterId`
      // because the Incoming list shows the sender.
      .innerJoin(users, eq(friendships.addresseeId, users.userId))
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(
        and(
          eq(friendships.requesterId, requesterId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .orderBy(desc(friendships.createdAt));

    return rows.map((r) => ({
      friendshipId: r.friendshipId,
      requesterId: r.requesterId,
      addresseeId: r.addresseeId,
      requesterUsername: r.username,
      requesterDisplayName: r.displayName,
      requesterAvatarUrl: r.avatarUrl,
      addresseeUsername: r.username,
      addresseeDisplayName: r.displayName,
      addresseeAvatarUrl: r.avatarUrl,
      createdAt: r.createdAt,
    }));
  }

  /**
   * Mark a pending friend request as accepted or rejected. Like
   * `cancelFriendRequestById`, this filters on `status='pending'` AND
   * `isNull(deletedAt)` so a tombstoned row (one that the requester
   * cancelled concurrently) cannot be flipped out of the pending
   * state. Returns the row count so the caller can detect the
   * "already terminal" race and surface
   * `SOCIAL_FRIEND_REQUEST_NOT_FOUND` rather than silently succeed.
   */
  async respondToFriendRequest(
    params: RespondToFriendRequestParams,
    requesterId: string,
  ): Promise<number> {
    const newStatus = params.accept ? 'accepted' : 'rejected';
    const now = new Date().toISOString();

    const result = await this.db
      .update(friendships)
      .set({
        status: newStatus,
        updatedAt: now,
        ...(params.accept ? {} : { deletedAt: now }),
      })
      .where(
        and(
          eq(friendships.friendshipId, params.friendshipId),
          eq(friendships.addresseeId, requesterId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .returning({ friendshipId: friendships.friendshipId });

    return result.length;
  }

  /**
   * Soft-delete a pending friend request that the requester is
   * cancelling. Unlike `removeFriend`, this targets the row by its
   * `friendshipId` (so it cannot accidentally match an accepted
   * friendship with the same pair of users) and is restricted to
   * `status='pending'` so a no-longer-cancellable row is a no-op
   * rather than a silent success.
   *
   * Returns the number of rows updated so the caller can detect the
   * "already terminal" case (0) and surface `SOCIAL_FRIEND_REQUEST_NOT_FOUND`
   * upstream, matching the audit-friendly semantics of `removeFriend`.
   */
  async cancelFriendRequestById(friendshipId: string): Promise<number> {
    const now = new Date().toISOString();
    const result = await this.db
      .update(friendships)
      .set({ deletedAt: now, updatedAt: now })
      .where(
        and(
          eq(friendships.friendshipId, friendshipId),
          eq(friendships.status, 'pending'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .returning({ friendshipId: friendships.friendshipId });

    return result.length;
  }

  async getFriends(userId: string, limit: number, cursor?: string): Promise<Friend[]> {
    const baseCondition = or(
      eq(friendships.requesterId, userId),
      eq(friendships.addresseeId, userId),
    );

    const cursorCondition = cursor ? lte(friendships.updatedAt, cursor) : undefined;

    const whereClause = cursor
      ? and(
          baseCondition,
          eq(friendships.status, 'accepted'),
          notDeleted(friendships.deletedAt),
          cursorCondition,
        )
      : and(baseCondition, eq(friendships.status, 'accepted'), notDeleted(friendships.deletedAt));

    const rows = await this.db
      .select({
        friendshipId: friendships.friendshipId,
        userId: sql<string>`CASE WHEN ${friendships.requesterId} = ${userId} THEN ${friendships.addresseeId} ELSE ${friendships.requesterId} END`,
        createdAt: friendships.updatedAt,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
      })
      .from(friendships)
      .innerJoin(
        users,
        sql`CASE WHEN ${friendships.requesterId} = ${userId} THEN ${friendships.addresseeId} ELSE ${friendships.requesterId} END = ${users.userId}`,
      )
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(whereClause)
      .orderBy(desc(friendships.updatedAt))
      .limit(limit + 1);

    return rows.map((r) => ({
      friendshipId: r.friendshipId,
      userId: r.userId,
      username: r.username,
      displayName: r.displayName,
      avatarUrl: r.avatarUrl,
      friendSince: r.createdAt,
    }));
  }

  async getFriendCount(userId: string): Promise<number> {
    const result = await this.db
      .select({ count: count() })
      .from(friendships)
      .where(
        and(
          or(eq(friendships.requesterId, userId), eq(friendships.addresseeId, userId)),
          eq(friendships.status, 'accepted'),
          notDeleted(friendships.deletedAt),
        ),
      );

    return Number(result[0]?.count ?? 0);
  }

  async removeFriend(userId: string, friendId: string): Promise<number> {
    return this.removeFriendInTx(this.db, userId, friendId);
  }

  async removeFriendInTx(
    tx: FriendshipExecutor,
    userId: string,
    friendId: string,
  ): Promise<number> {
    const now = new Date().toISOString();
    const result = await tx.execute<{ friendshipId: string }>(sql`
      UPDATE friendships
      SET deleted_at = ${now}::timestamptz,
          updated_at = ${now}::timestamptz
      WHERE status = 'accepted'
        AND deleted_at IS NULL
        AND (
          (requester_id = ${userId}::uuid AND addressee_id = ${friendId}::uuid)
          OR (requester_id = ${friendId}::uuid AND addressee_id = ${userId}::uuid)
        )
      RETURNING friendship_id AS "friendshipId"
    `);

    return result.rows.length;
  }

  async cancelAllRelationshipsInTx(
    tx: FriendshipExecutor,
    userId: string,
    targetId: string,
  ): Promise<number> {
    const now = new Date().toISOString();
    const result = await tx.execute<{ friendshipId: string }>(sql`
      UPDATE friendships
      SET deleted_at = ${now}::timestamptz,
          updated_at = ${now}::timestamptz
      WHERE status IN ('accepted', 'pending')
        AND deleted_at IS NULL
        AND (
          (requester_id = ${userId}::uuid AND addressee_id = ${targetId}::uuid)
          OR (requester_id = ${targetId}::uuid AND addressee_id = ${userId}::uuid)
        )
      RETURNING friendship_id AS "friendshipId"
    `);

    return result.rows.length;
  }

  async findAcceptedFriendship(userId: string, friendId: string): Promise<Friendship | null> {
    const [row] = await this.db
      .select()
      .from(friendships)
      .where(
        and(
          or(
            and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, friendId)),
            and(eq(friendships.requesterId, friendId), eq(friendships.addresseeId, userId)),
          ),
          eq(friendships.status, 'accepted'),
          notDeleted(friendships.deletedAt),
        ),
      )
      .orderBy(desc(friendships.createdAt), desc(friendships.friendshipId))
      .limit(1);

    return row ?? null;
  }

  async getAcceptedFriendIdsAmong(
    userId: string,
    candidateIds: readonly string[],
  ): Promise<Set<string>> {
    if (candidateIds.length === 0) {
      return new Set();
    }
    const candidateIdsArray = sql`ARRAY[${sql.join(
      candidateIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}]::uuid[]`;
    const result = await this.db.execute<{ friend_id: string }>(sql`
      SELECT
        CASE WHEN requester_id = ${userId}::uuid THEN addressee_id ELSE requester_id END AS friend_id
      FROM friendships
      WHERE status = 'accepted'
        AND deleted_at IS NULL
        AND (
          (requester_id = ${userId}::uuid AND addressee_id = ANY(${candidateIdsArray}))
          OR (addressee_id = ${userId}::uuid AND requester_id = ANY(${candidateIdsArray}))
        )
    `);
    return new Set(result.rows.map((r) => r.friend_id));
  }

  async getMutualFriends(
    userId: string,
    targetUserId: string,
    cursor?: string | null,
    limit?: number,
  ): Promise<PaginatedMutualFriendsResult> {
    const effectiveLimit = limit ?? 20;

    const cursorCondition = decodeMutualFriendsCursorCondition(cursor);

    const u = aliasedTable(users, 'u');
    const up = aliasedTable(userProfiles, 'up');

    const mutualFriendsQuery = sql<{
      userId: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    }>`
      WITH user_friends AS (
        SELECT CASE
          WHEN ${friendships.requesterId} = ${userId} THEN ${friendships.addresseeId}
          ELSE ${friendships.requesterId}
        END AS friend_id
        FROM ${friendships}
        WHERE (${friendships.requesterId} = ${userId} OR ${friendships.addresseeId} = ${userId})
          AND ${friendships.status} = 'accepted'
          AND ${friendships.deletedAt} IS NULL
      ),
      target_friends AS (
        SELECT CASE
          WHEN ${friendships.requesterId} = ${targetUserId} THEN ${friendships.addresseeId}
          ELSE ${friendships.requesterId}
        END AS friend_id
        FROM ${friendships}
        WHERE (${friendships.requesterId} = ${targetUserId} OR ${friendships.addresseeId} = ${targetUserId})
          AND ${friendships.status} = 'accepted'
          AND ${friendships.deletedAt} IS NULL
      ),
      shared_friends AS (
        SELECT uf.friend_id AS user_id
        FROM user_friends uf
        INNER JOIN target_friends tf ON tf.friend_id = uf.friend_id
        WHERE uf.friend_id NOT IN (
          SELECT ${blockedUsers.blockedId}
          FROM ${blockedUsers}
          WHERE ${blockedUsers.blockerId} = ${userId}
            AND ${blockedUsers.deletedAt} IS NULL
          UNION
          SELECT ${blockedUsers.blockerId}
          FROM ${blockedUsers}
          WHERE ${blockedUsers.blockedId} = ${userId}
            AND ${blockedUsers.deletedAt} IS NULL
          UNION
          SELECT ${blockedUsers.blockedId}
          FROM ${blockedUsers}
          WHERE ${blockedUsers.blockerId} = ${targetUserId}
            AND ${blockedUsers.deletedAt} IS NULL
          UNION
          SELECT ${blockedUsers.blockerId}
          FROM ${blockedUsers}
          WHERE ${blockedUsers.blockedId} = ${targetUserId}
            AND ${blockedUsers.deletedAt} IS NULL
        )
      )
      SELECT
        ${u.userId} AS "userId",
        ${u.username} AS username,
        ${up.displayName} AS "displayName",
        ${up.avatarUrl} AS "avatarUrl"
      FROM shared_friends sf
      INNER JOIN ${users} u ON ${u.userId} = sf.user_id
      LEFT JOIN ${userProfiles} up ON ${up.userId} = ${u.userId}
      WHERE ${u.deletedAt} IS NULL
    `;

    const rowsResult = await this.db.execute(sql<{
      userId: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    }>`
      SELECT *
      FROM (${mutualFriendsQuery}) mutual_friends
      WHERE 1=1 ${cursorCondition}
      ORDER BY mutual_friends.username ASC
      LIMIT ${effectiveLimit + 1}
    `);

    const typedMutualFriendRows = rowsResult.rows as Array<{
      userId: string;
      username: string;
      displayName: string | null;
      avatarUrl: string | null;
    }>;
    const page = sliceWithCursor(typedMutualFriendRows, effectiveLimit, (last) =>
      encodeUsernameCursor({ username: last.username }),
    );

    return {
      items: page.items.map((row) => ({
        userId: row.userId,
        username: row.username,
        displayName: row.displayName,
        avatarUrl: row.avatarUrl,
      })),
      pagination: {
        kind: 'cursor',
        limit: effectiveLimit,
        hasNextPage: page.hasNextPage,
        nextCursor: page.nextCursor,
      },
    };
  }
}

function decodeMutualFriendsCursorCondition(cursor: string | null | undefined) {
  if (!cursor) return sql``;
  const decoded = decodeBase64JsonCursor<{ username?: unknown }>(cursor);
  if (typeof decoded.username !== 'string') {
    throw new BadRequestException('Invalid cursor');
  }
  return sql`AND mutual_friends.username > ${decoded.username}`;
}
