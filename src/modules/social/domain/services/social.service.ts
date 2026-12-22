import { Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import {
  SOCIAL_REPOSITORY_PORT,
  FRIENDSHIP_REPOSITORY_PORT,
  BLOCK_REPOSITORY_PORT,
  type SocialRepositoryPort,
  type FriendshipRepositoryPort,
  type BlockRepositoryPort,
} from '../ports';
import { SOCIAL_DOMAIN_EVENT_BUS, type SocialDomainEventBusPort } from '../ports';
import {
  USER_SEARCH_PORT,
  type UserSearchPort,
} from '@/modules/user/domain/ports/user-search.port';
import { RANKING_PORT, type RankingPort } from '../ports/ranking.port';
import {
  USER_REPOSITORY_PORT,
  type UserRepositoryPort,
} from '@/modules/user/domain/ports/user-repository.port';
import type { UsernameSuggestion } from '@/modules/user/domain/ports/user-search.port';
import type {
  FriendRequest,
  Friend,
  SocialCounts,
  RelationshipStatus,
  CreateFriendRequestParams,
  SearchableUser,
  FriendLeaderboard,
  FriendRankingEntry,
  PaginatedMutualFriendsResult,
} from '../types/social.types';
import {
  SelfFriendRequestError,
  AlreadyFriendsError,
  BlockedUserError,
  UserBlockedError,
  PendingRequestExistsError,
  FriendRequestNotFoundError,
  FriendRequestForbiddenError,
  FriendListForbiddenError,
  FriendshipNotFoundError,
  UserNotBlockedError,
  SocialConsistencyError,
} from '../errors/social.errors';
import { isPostgresUniqueViolation } from '@/common/utils/db-error.util';
import { AuditLogService } from '@/common/audit/audit-log.service';
import { SocialCacheService } from '../../infrastructure/cache/social-cache.service';
import { STORAGE_PORT, type StoragePort } from '@/core/storage/storage.port';

@Injectable()
export class SocialService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(FRIENDSHIP_REPOSITORY_PORT)
    private readonly friendshipRepository: FriendshipRepositoryPort,
    @Inject(BLOCK_REPOSITORY_PORT)
    private readonly blockRepository: BlockRepositoryPort,
    @Inject(SOCIAL_REPOSITORY_PORT)
    private readonly socialRepository: SocialRepositoryPort,
    @Inject(SOCIAL_DOMAIN_EVENT_BUS)
    private readonly eventBus: SocialDomainEventBusPort,
    @Inject(USER_SEARCH_PORT)
    private readonly userSearch: UserSearchPort,
    @Inject(RANKING_PORT)
    private readonly ranking: RankingPort,
    @Inject(USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(STORAGE_PORT)
    private readonly storage: StoragePort,
    private readonly auditLogService: AuditLogService,
    private readonly socialCacheService: SocialCacheService,
    @InjectPinoLogger(SocialService.name)
    private readonly logger: PinoLogger,
  ) {}

  async sendFriendRequest(
    requesterId: string,
    params: CreateFriendRequestParams,
  ): Promise<FriendRequest> {
    const { addresseeId } = params;

    if (requesterId === addresseeId) {
      throw new SelfFriendRequestError();
    }

    const relationship = await this.socialRepository.getRelationshipStatus(
      requesterId,
      addresseeId,
    );

    if (relationship.isBlocked) {
      throw new BlockedUserError();
    }

    if (relationship.isBlockedBy) {
      throw new UserBlockedError();
    }

    if (relationship.isFriend) {
      throw new AlreadyFriendsError();
    }

    if (relationship.hasPendingRequest) {
      throw new PendingRequestExistsError();
    }

    try {
      const { friendship, friendRequest, addresseeUsername } =
        await this.friendshipRepository.createFriendRequestFull(requesterId, addresseeId);

      this.logger.info({
        event: 'friend_request_sent',
        requesterId,
        addresseeId,
      });

      this.eventBus.emitFriendRequestSent({
        eventType: 'friend_request_sent',
        friendshipId: friendship.friendshipId,
        requesterId,
        requesterUsername: friendRequest.requesterUsername,
        addresseeId,
        addresseeUsername,
        timestamp: new Date(),
      });

      return friendRequest;
    } catch (error) {
      if (isPostgresUniqueViolation(error)) {
        throw new PendingRequestExistsError();
      }
      throw error;
    }
  }

  async respondToFriendRequest(
    userId: string,
    friendshipId: string,
    accept: boolean,
  ): Promise<void> {
    const friendship = await this.friendshipRepository.getFriendRequest(friendshipId);

    if (!friendship) {
      throw new FriendRequestNotFoundError(friendshipId);
    }

    if (friendship.addresseeId !== userId) {
      throw new FriendRequestForbiddenError();
    }

    if (accept) {
      const [isBlocked, isBlockedBy] = await Promise.all([
        this.blockRepository.isBlocked(userId, friendship.requesterId),
        this.blockRepository.isBlocked(friendship.requesterId, userId),
      ]);
      if (isBlocked) {
        throw new BlockedUserError();
      }
      if (isBlockedBy) {
        throw new UserBlockedError();
      }
    }

    const updatedCount = await this.friendshipRepository.respondToFriendRequest(
      { friendshipId, accept },
      userId,
    );

    if (updatedCount === 0) {
      throw new FriendRequestNotFoundError(friendshipId);
    }

    this.logger.info({
      event: accept ? 'friend_request_accepted' : 'friend_request_rejected',
      friendshipId,
      userId,
    });

    // Emit domain event
    if (accept) {
      let addresseeUsername = '';
      try {
        const addressee = await this.userRepository.findMeById(friendship.addresseeId);
        addresseeUsername = addressee?.username ?? '';
      } catch (err) {
        this.logger.warn({
          event: 'friend_request_accepted_username_lookup_failed',
          friendshipId,
          addresseeId: friendship.addresseeId,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      this.eventBus.emitFriendRequestAccepted({
        eventType: 'friend_request_accepted',
        friendshipId,
        requesterId: friendship.requesterId,
        addresseeId: friendship.addresseeId,
        addresseeUsername,
        timestamp: new Date(),
      });
    } else {
      this.eventBus.emitFriendRequestRejected({
        eventType: 'friend_request_rejected',
        friendshipId,
        requesterId: friendship.requesterId,
        addresseeId: friendship.addresseeId,
        timestamp: new Date(),
      });
    }
  }

  async cancelFriendRequest(requesterId: string, friendshipId: string): Promise<void> {
    const friendship = await this.friendshipRepository.getFriendRequest(friendshipId);

    if (!friendship) {
      throw new FriendRequestNotFoundError(friendshipId);
    }

    if (friendship.requesterId !== requesterId) {
      throw new FriendRequestForbiddenError();
    }

    if (friendship.status !== 'pending') {
      throw new FriendRequestNotFoundError(friendshipId);
    }

    const addresseeId = friendship.addresseeId;
    const updatedCount = await this.friendshipRepository.cancelFriendRequestById(friendshipId);

    if (updatedCount === 0) {
      throw new FriendRequestNotFoundError(friendshipId);
    }

    // Invalidate social counts cache for both users
    await this.socialCacheService.invalidateCountsBatch([requesterId, addresseeId]);

    this.logger.info({
      event: 'friend_request_cancelled',
      friendshipId,
      requesterId,
    });

    // Emit domain event
    this.eventBus.emitFriendRequestCancelled({
      eventType: 'friend_request_cancelled',
      friendshipId,
      requesterId,
      addresseeId,
      timestamp: new Date(),
    });
  }

  async getPendingRequests(userId: string): Promise<FriendRequest[]> {
    return this.friendshipRepository.getPendingRequests(userId);
  }

  async getSentRequests(userId: string): Promise<FriendRequest[]> {
    return this.friendshipRepository.getSentRequests(userId);
  }

  async getFriends(userId: string, limit: number, cursor?: string | null): Promise<Friend[]> {
    return this.friendshipRepository.getFriends(userId, limit, cursor ?? undefined);
  }

  /**
   * Read another user's friend list with explicit access control.
   *
   * Allowed when:
   *   - the requester is the target themselves (own data), or
   *   - the requester and the target are mutual friends and
   *     neither side has blocked the other.
   */
  async getFriendsOfUser(
    requesterId: string,
    targetUserId: string,
    limit: number,
    cursor?: string | null,
  ): Promise<Friend[]> {
    if (requesterId === targetUserId) {
      return this.friendshipRepository.getFriends(targetUserId, limit, cursor ?? undefined);
    }

    const relationship = await this.socialRepository.getRelationshipStatus(
      requesterId,
      targetUserId,
    );

    if (relationship.isBlocked || relationship.isBlockedBy) {
      throw new BlockedUserError();
    }

    if (!relationship.isFriend) {
      throw new FriendListForbiddenError();
    }

    return this.friendshipRepository.getFriends(targetUserId, limit, cursor ?? undefined);
  }

  async getFriendCount(userId: string): Promise<number> {
    return this.friendshipRepository.getFriendCount(userId);
  }

  async removeFriend(userId: string, friendId: string): Promise<void> {
    if (userId === friendId) {
      throw new SelfFriendRequestError();
    }

    const friendship = await this.friendshipRepository.findAcceptedFriendship(userId, friendId);
    if (!friendship) {
      throw new FriendshipNotFoundError(friendId);
    }

    const affected = await this.friendshipRepository.removeFriend(userId, friendId);
    if (affected === 0) {
      throw new SocialConsistencyError('removing friend', friendId);
    }

    await this.socialCacheService.invalidateCountsBatch([userId, friendId]);

    this.logger.info({
      event: 'friend_removed',
      userId,
      friendId,
    });

    // Emit domain event
    this.eventBus.emitFriendRemoved({
      eventType: 'friend_removed',
      userId,
      friendId,
      timestamp: new Date(),
    });
  }

  async blockUser(blockerId: string, blockedId: string, reason?: string): Promise<void> {
    if (blockerId === blockedId) {
      throw new SelfFriendRequestError();
    }

    await this.db.transaction(async (tx) => {
      await this.blockRepository.blockUserInTx(tx, blockerId, blockedId, reason);

      if (typeof this.friendshipRepository.cancelAllRelationshipsInTx === 'function') {
        await this.friendshipRepository.cancelAllRelationshipsInTx(tx, blockerId, blockedId);
      } else {
        await this.friendshipRepository.removeFriendInTx(tx, blockerId, blockedId);
      }

      await this.auditLogService.recordWithExecutor(tx, {
        eventType: 'social.user.blocked',
        domain: 'social',
        action: 'user.blocked',
        actorId: blockerId,
        subjectUserId: blockedId,
        metadata: {
          reason: reason ?? null,
        },
      });
    });

    this.logger.info({
      event: 'user_blocked',
      blockerId,
      blockedId,
      hasReason: Boolean(reason),
    });

    this.eventBus.emitUserBlocked({
      eventType: 'user_blocked',
      blockerId,
      blockedId,
      reason: reason ?? null,
      timestamp: new Date(),
    });
  }

  async unblockUser(blockerId: string, blockedId: string): Promise<void> {
    if (blockerId === blockedId) {
      throw new SelfFriendRequestError();
    }

    const block = await this.blockRepository.findActiveBlock(blockerId, blockedId);
    if (!block) {
      throw new UserNotBlockedError(blockedId);
    }

    const updatedCount = await this.db.transaction(async (tx) => {
      const count = await this.blockRepository.unblockUserInTx(tx, blockerId, blockedId);

      if (count === 0) {
        return 0;
      }

      await this.auditLogService.recordWithExecutor(tx, {
        eventType: 'social.user.unblocked',
        domain: 'social',
        action: 'user.unblocked',
        actorId: blockerId,
        subjectUserId: blockedId,
      });

      return count;
    });

    if (updatedCount === 0) {
      this.logger.info({
        event: 'user_unblock_race_noop',
        blockerId,
        blockedId,
        blockId: block.blockId,
      });
      return;
    }

    await this.socialCacheService.invalidateCountsBatch([blockerId, blockedId]);

    this.logger.info({
      event: 'user_unblocked',
      blockerId,
      blockedId,
    });

    this.eventBus.emitUserUnblocked({
      eventType: 'user_unblocked',
      blockerId,
      blockedId,
      timestamp: new Date(),
    });
  }

  async getBlockedUsers(blockerId: string): Promise<
    {
      blockedId: string;
      username?: string;
      displayName?: string | null;
      avatarUrl?: string | null;
      reason: string | null;
      createdAt?: string;
    }[]
  > {
    const blocked = await this.blockRepository.getBlockedUsers(blockerId);
    return blocked.map((b) => ({
      blockedId: b.blockedId,
      username: b.username,
      displayName: b.displayName ?? null,
      avatarUrl: b.avatarUrl ?? null,
      reason: b.reason,
      createdAt: b.createdAt,
    }));
  }

  async getMutualFriends(
    requesterId: string,
    targetUserId: string,
    cursor?: string | null,
    limit?: number,
  ): Promise<PaginatedMutualFriendsResult> {
    const relationship = await this.socialRepository.getRelationshipStatus(
      requesterId,
      targetUserId,
    );

    if (relationship.isBlocked || relationship.isBlockedBy) {
      throw new BlockedUserError();
    }

    return this.friendshipRepository.getMutualFriends(requesterId, targetUserId, cursor, limit);
  }

  async getRelationshipStatus(userId: string, targetId: string): Promise<RelationshipStatus> {
    return await this.socialRepository.getRelationshipStatus(userId, targetId);
  }

  async getSocialCounts(userId: string): Promise<SocialCounts> {
    return this.socialCacheService.getCountsWithCache(userId, () =>
      this.socialRepository.getSocialCounts(userId),
    );
  }

  async searchUsernameSuggestions(query: string, limit: number): Promise<UsernameSuggestion[]> {
    return await this.userSearch.searchUsernameSuggestions(query, limit);
  }

  /**
   * Search users for adding as friends.
   * Excludes the searcher, users the searcher has blocked, and
   * users who have blocked the searcher.
   */
  async searchUsers(searcherId: string, query: string, limit: number): Promise<SearchableUser[]> {
    const trimmed = query.trim();

    const users = await this.userSearch.searchUsers(trimmed, limit, searcherId);

    if (users.length === 0) {
      return [];
    }

    const userIds = users.map((u) => u.userId);
    const statusMap = await this.socialRepository.getRelationshipStatusesBatch(searcherId, userIds);

    const searchableUsers: SearchableUser[] = users.flatMap((user) => {
      const status = statusMap.get(user.userId) ?? {
        isFriend: false,
        hasPendingRequest: false,
        isBlocked: false,
        isBlockedBy: false,
      };
      if (status.isBlocked || status.isBlockedBy) {
        return [];
      }
      const avatarUrl = user.avatarPublicId
        ? this.storage.deriveUrl(user.avatarPublicId, 'avatar')
        : user.avatarUrl;
      return [
        {
          userId: user.userId,
          username: user.username,
          displayName: user.displayName,
          avatarUrl,
          isFriend: status.isFriend,
          hasPendingRequest: status.hasPendingRequest,
          isBlocked: status.isBlocked,
          isBlockedBy: status.isBlockedBy,
        },
      ];
    });

    return searchableUsers;
  }

  /**
   * Get leaderboard of friends sorted by XP.
   * Supports weekly, monthly, and all-time rankings.
   */
  async getFriendLeaderboard(
    userId: string,
    period: 'weekly' | 'monthly' | 'all_time',
    limit: number = 20,
  ): Promise<FriendLeaderboard> {
    const friendFetchLimit = Math.max(limit * 3, 50);
    const friends = await this.socialRepository.getFriends(userId, friendFetchLimit, null);

    if (friends.length === 0) {
      return {
        period,
        entries: [],
        currentUserRank: null,
        totalParticipants: 0,
      };
    }

    const friendIds = friends.map((f) => f.userId);
    const participantIds = friendIds.includes(userId) ? friendIds : [...friendIds, userId];

    const [rankings, trends, currentUser] = await Promise.all([
      this.ranking.getRankingsForUsers(participantIds, period),
      this.ranking.getRankTrendsForUsers(participantIds, ['weekly', 'monthly']),
      this.userRepository.findMeById(userId),
    ]);

    const participants = [
      ...friends,
      ...(currentUser && !friendIds.includes(userId)
        ? [
            {
              userId: currentUser.userId,
              username: currentUser.username,
              displayName: currentUser.displayName ?? null,
              avatarUrl: currentUser.avatarUrl ?? null,
              friendSince: new Date().toISOString(),
            },
          ]
        : []),
    ];

    const entries: FriendRankingEntry[] = participants
      .map((friend) => {
        const ranking = rankings.get(friend.userId);
        const userTrends = trends.get(friend.userId) ?? [];
        const weeklyTrend = userTrends.find((t) => t.period === 'weekly') ?? null;
        const monthlyTrend = userTrends.find((t) => t.period === 'monthly') ?? null;
        return {
          rank: 0,
          userId: friend.userId,
          username: friend.username,
          displayName: friend.displayName,
          avatarUrl: friend.avatarUrl,
          xp: ranking?.xp ?? 0,
          friendSince: friend.friendSince,
          weeklyRankTrend: weeklyTrend
            ? {
                period: weeklyTrend.period,
                currentRank: weeklyTrend.currentRank,
                previousRank: weeklyTrend.previousRank,
                change: weeklyTrend.change,
                direction: weeklyTrend.direction,
                currentXp: weeklyTrend.currentXp,
                previousXp: weeklyTrend.previousXp,
              }
            : null,
          monthlyRankTrend: monthlyTrend
            ? {
                period: monthlyTrend.period,
                currentRank: monthlyTrend.currentRank,
                previousRank: monthlyTrend.previousRank,
                change: monthlyTrend.change,
                direction: monthlyTrend.direction,
                currentXp: monthlyTrend.currentXp,
                previousXp: monthlyTrend.previousXp,
              }
            : null,
        };
      })
      .filter((e) => e.xp > 0)
      .sort((a, b) => b.xp - a.xp);

    let currentRank = 0;
    let currentXp = -1;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].xp !== currentXp) {
        currentRank = i + 1;
        currentXp = entries[i].xp;
      }
      entries[i].rank = currentRank;
    }

    const currentUserEntry = entries.find((e) => e.userId === userId);
    const currentUserRank = currentUserEntry?.rank ?? null;

    const limitedEntries = entries.slice(0, limit);

    return {
      period,
      entries: limitedEntries,
      currentUserRank,
      totalParticipants: entries.length,
    };
  }
}
