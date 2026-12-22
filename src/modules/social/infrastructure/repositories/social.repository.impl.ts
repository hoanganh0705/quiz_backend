import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import type { SocialRepositoryPort } from '../../domain/ports/social-ports';
import type {
  SocialCounts,
  RelationshipStatus,
  RespondToFriendRequestParams,
} from '../../domain/types/social.types';
import {
  FRIENDSHIP_REPOSITORY_PORT,
  type FriendshipRepositoryPort,
} from '../../domain/ports/friendship-ports';
import { BLOCK_REPOSITORY_PORT, type BlockRepositoryPort } from '../../domain/ports/block-ports';

@Injectable()
export class SocialRepository implements SocialRepositoryPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(FRIENDSHIP_REPOSITORY_PORT)
    private readonly friendshipRepository: FriendshipRepositoryPort,
    @Inject(BLOCK_REPOSITORY_PORT)
    private readonly blockRepository: BlockRepositoryPort,
  ) {}

  async getSocialCounts(userId: string): Promise<SocialCounts> {
    const friendCount = await this.friendshipRepository.getFriendCount(userId);

    return {
      friendCount,
      followerCount: 0,
      followingCount: 0,
    };
  }

  // Cross-domain methods
  async getRelationshipStatus(userId: string, targetId: string): Promise<RelationshipStatus> {
    const [statusRes, blockedResult, blockedByResult] = await Promise.all([
      this.db.execute<{ is_friend: boolean; has_pending: boolean }>(sql`
        SELECT
          EXISTS(
            SELECT 1 FROM friendships f
            WHERE ((f.requester_id = ${userId}::uuid AND f.addressee_id = ${targetId}::uuid)
                OR (f.requester_id = ${targetId}::uuid AND f.addressee_id = ${userId}::uuid))
              AND f.status = 'accepted'
              AND f.deleted_at IS NULL
          ) AS is_friend,
          EXISTS(
            SELECT 1 FROM friendships f
            WHERE ((f.requester_id = ${userId}::uuid AND f.addressee_id = ${targetId}::uuid)
                OR (f.requester_id = ${targetId}::uuid AND f.addressee_id = ${userId}::uuid))
              AND f.status = 'pending'
              AND f.deleted_at IS NULL
          ) AS has_pending
      `),
      this.blockRepository.isBlocked(userId, targetId),
      this.blockRepository.isBlocked(targetId, userId),
    ]);

    const statusRow = statusRes.rows[0] as { is_friend: boolean; has_pending: boolean } | undefined;

    return {
      isFriend: statusRow?.is_friend ?? false,
      hasPendingRequest: statusRow?.has_pending ?? false,
      isBlocked: blockedResult,
      isBlockedBy: blockedByResult,
    };
  }

  /**
   * Batch fetch relationship statuses for multiple target users.
   * Optimizes N+1 queries by using a single raw SQL query with CTEs.
   */
  async getRelationshipStatusesBatch(
    userId: string,
    targetIds: string[],
  ): Promise<Map<string, RelationshipStatus>> {
    if (targetIds.length === 0) {
      return new Map();
    }

    const targetSet = new Set(targetIds);
    const targetIdsArray = sql`ARRAY[${sql.join(
      targetIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}]::uuid[]`;

    const rows = await this.db.execute(sql<{
      target_id: string;
      relationship_type: string;
    }>`
      WITH
        friendships_cte AS (
          SELECT
            CASE WHEN f.requester_id = ${userId}::uuid THEN f.addressee_id ELSE f.requester_id END AS target_id,
            'friend' AS relationship_type
          FROM friendships f
          WHERE (
              (f.requester_id = ${userId}::uuid AND f.addressee_id = ANY(${targetIdsArray}))
              OR (f.addressee_id = ${userId}::uuid AND f.requester_id = ANY(${targetIdsArray}))
            )
            AND f.status = 'accepted'
            AND f.deleted_at IS NULL
        ),
        pending_sent_cte AS (
          SELECT addressee_id AS target_id, 'pending_sent' AS relationship_type
          FROM friendships
          WHERE requester_id = ${userId}::uuid
            AND addressee_id = ANY(${targetIdsArray})
            AND status = 'pending'
            AND deleted_at IS NULL
        ),
        pending_received_cte AS (
          SELECT requester_id AS target_id, 'pending_received' AS relationship_type
          FROM friendships
          WHERE addressee_id = ${userId}::uuid
            AND requester_id = ANY(${targetIdsArray})
            AND status = 'pending'
            AND deleted_at IS NULL
        ),
        blocked_cte AS (
          SELECT blocked_id AS target_id, 'blocked' AS relationship_type
          FROM blocked_users
          WHERE blocker_id = ${userId}::uuid
            AND blocked_id = ANY(${targetIdsArray})
            AND deleted_at IS NULL
        ),
        blocked_by_cte AS (
          SELECT blocker_id AS target_id, 'blocked_by' AS relationship_type
          FROM blocked_users
          WHERE blocked_id = ${userId}::uuid
            AND blocker_id = ANY(${targetIdsArray})
            AND deleted_at IS NULL
        ),
        all_relationships AS (
          SELECT target_id, relationship_type FROM friendships_cte
          UNION ALL SELECT target_id, relationship_type FROM pending_sent_cte
          UNION ALL SELECT target_id, relationship_type FROM pending_received_cte
          UNION ALL SELECT target_id, relationship_type FROM blocked_cte
          UNION ALL SELECT target_id, relationship_type FROM blocked_by_cte
        )
      SELECT target_id, relationship_type FROM all_relationships
    `);

    const isFriend = new Set<string>();
    const hasPendingSent = new Set<string>();
    const hasPendingReceived = new Set<string>();
    const isBlocked = new Set<string>();
    const isBlockedBy = new Set<string>();

    for (const row of rows.rows as Array<{ target_id: string; relationship_type: string }>) {
      if (!targetSet.has(row.target_id)) continue;
      switch (row.relationship_type) {
        case 'friend':
          isFriend.add(row.target_id);
          break;
        case 'pending_sent':
          hasPendingSent.add(row.target_id);
          break;
        case 'pending_received':
          hasPendingReceived.add(row.target_id);
          break;
        case 'blocked':
          isBlocked.add(row.target_id);
          break;
        case 'blocked_by':
          isBlockedBy.add(row.target_id);
          break;
      }
    }

    const result = new Map<string, RelationshipStatus>();
    for (const targetId of targetIds) {
      result.set(targetId, {
        isFriend: isFriend.has(targetId),
        hasPendingRequest: hasPendingSent.has(targetId) || hasPendingReceived.has(targetId),
        isBlocked: isBlocked.has(targetId),
        isBlockedBy: isBlockedBy.has(targetId),
      });
    }

    return result;
  }

  // Friend requests
  async createFriendRequest(requesterId: string, addresseeId: string) {
    return this.friendshipRepository.createFriendRequest(requesterId, addresseeId);
  }

  async getFriendRequest(friendshipId: string) {
    return this.friendshipRepository.getFriendRequest(friendshipId);
  }

  async getPendingRequests(addresseeId: string) {
    return this.friendshipRepository.getPendingRequests(addresseeId);
  }

  async getSentRequests(requesterId: string) {
    return this.friendshipRepository.getSentRequests(requesterId);
  }

  async respondToFriendRequest(params: RespondToFriendRequestParams, requesterId: string) {
    return this.friendshipRepository.respondToFriendRequest(params, requesterId);
  }

  async cancelFriendRequestById(friendshipId: string) {
    return this.friendshipRepository.cancelFriendRequestById(friendshipId);
  }

  // Friends
  async getFriends(userId: string, limit: number, cursor?: string | null) {
    return this.friendshipRepository.getFriends(userId, limit, cursor ?? undefined);
  }

  async getFriendCount(userId: string) {
    return this.friendshipRepository.getFriendCount(userId);
  }

  async removeFriend(userId: string, friendId: string) {
    return this.friendshipRepository.removeFriend(userId, friendId);
  }

  async findAcceptedFriendship(userId: string, friendId: string) {
    return this.friendshipRepository.findAcceptedFriendship(userId, friendId);
  }

  async getMutualFriends(
    userId: string,
    targetUserId: string,
    cursor?: string | null,
    limit?: number,
  ) {
    return this.friendshipRepository.getMutualFriends(userId, targetUserId, cursor, limit);
  }

  // Blocking
  async blockUser(blockerId: string, blockedId: string, reason?: string) {
    return this.blockRepository.blockUser(blockerId, blockedId, reason);
  }

  async unblockUser(blockerId: string, blockedId: string) {
    return this.blockRepository.unblockUser(blockerId, blockedId);
  }

  async findActiveBlock(blockerId: string, blockedId: string) {
    return this.blockRepository.findActiveBlock(blockerId, blockedId);
  }

  async isBlocked(blockerId: string, blockedId: string) {
    return this.blockRepository.isBlocked(blockerId, blockedId);
  }

  async getBlockedUsers(blockerId: string) {
    return this.blockRepository.getBlockedUsers(blockerId);
  }
}
