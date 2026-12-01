import { Injectable } from '@nestjs/common';
import { paginated, type PaginatedResult } from '@/common/responses/paginated-result';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { SocialService } from '../domain/services/social.service';
import type { BlockedUserDto } from '../dto/response/blocked.dto';
import type {
  FriendRequest,
  Friend,
  SocialCounts,
  RelationshipStatus,
  SearchableUser,
  FriendLeaderboard,
  PaginatedMutualFriendsResult,
} from '../domain/types/social.types';

@Injectable()
export class SocialApplicationService {
  constructor(private readonly socialService: SocialService) {}

  async searchUsers(user: JwtPayload, query: string, limit: number): Promise<SearchableUser[]> {
    return this.socialService.searchUsers(user.sub, query, limit);
  }

  async searchUsernameSuggestions(query: string, limit: number): Promise<string[]> {
    const suggestions = await this.socialService.searchUsernameSuggestions(query, limit);
    return suggestions.map((s) => s.username);
  }

  async getFriendLeaderboard(
    user: JwtPayload,
    period: 'weekly' | 'monthly' | 'all_time',
    limit: number = 20,
  ): Promise<FriendLeaderboard> {
    return this.socialService.getFriendLeaderboard(user.sub, period, limit);
  }

  async sendFriendRequest(user: JwtPayload, addresseeId: string): Promise<FriendRequest> {
    return this.socialService.sendFriendRequest(user.sub, { addresseeId });
  }

  async respondToFriendRequest(
    user: JwtPayload,
    friendshipId: string,
    accept: boolean,
  ): Promise<void> {
    return this.socialService.respondToFriendRequest(user.sub, friendshipId, accept);
  }

  async cancelFriendRequest(user: JwtPayload, friendshipId: string): Promise<void> {
    return this.socialService.cancelFriendRequest(user.sub, friendshipId);
  }

  async getPendingRequests(user: JwtPayload): Promise<FriendRequest[]> {
    return this.socialService.getPendingRequests(user.sub);
  }

  async getSentRequests(user: JwtPayload): Promise<FriendRequest[]> {
    return this.socialService.getSentRequests(user.sub);
  }

  async getFriends(
    user: JwtPayload,
    limit: number,
    cursor?: string | null,
  ): Promise<PaginatedResult<Friend>> {
    const items = await this.socialService.getFriends(user.sub, limit + 1, cursor);
    const hasNextPage = items.length > limit;
    const pageItems = hasNextPage ? items.slice(0, limit) : items;
    const nextCursor = hasNextPage ? (pageItems[pageItems.length - 1]?.friendSince ?? null) : null;
    return paginated(pageItems, {
      kind: 'cursor' as const,
      limit,
      hasNextPage,
      nextCursor,
    });
  }

  async getFriendsOfUser(
    requesterId: string,
    targetUserId: string,
    limit: number,
    cursor?: string | null,
  ): Promise<PaginatedResult<Friend>> {
    const items = await this.socialService.getFriendsOfUser(
      requesterId,
      targetUserId,
      limit + 1,
      cursor,
    );
    const hasNextPage = items.length > limit;
    const pageItems = hasNextPage ? items.slice(0, limit) : items;
    const nextCursor = hasNextPage ? (pageItems[pageItems.length - 1]?.friendSince ?? null) : null;
    return paginated(pageItems, {
      kind: 'cursor' as const,
      limit,
      hasNextPage,
      nextCursor,
    });
  }

  async getFriendCount(user: JwtPayload): Promise<number> {
    return this.socialService.getFriendCount(user.sub);
  }

  async removeFriend(user: JwtPayload, friendId: string): Promise<void> {
    return this.socialService.removeFriend(user.sub, friendId);
  }

  async blockUser(user: JwtPayload, blockedId: string, reason?: string): Promise<void> {
    return this.socialService.blockUser(user.sub, blockedId, reason);
  }

  async unblockUser(user: JwtPayload, blockedId: string): Promise<void> {
    return this.socialService.unblockUser(user.sub, blockedId);
  }

  async getBlockedUsers(user: JwtPayload): Promise<BlockedUserDto[]> {
    return this.socialService.getBlockedUsers(user.sub);
  }

  async getMutualFriends(
    user: JwtPayload,
    targetUserId: string,
    cursor?: string | null,
    limit?: number,
  ): Promise<PaginatedResult<PaginatedMutualFriendsResult['items'][number]>> {
    return this.socialService.getMutualFriends(user.sub, targetUserId, cursor, limit ?? 20);
  }

  async getRelationshipStatus(user: JwtPayload, targetId: string): Promise<RelationshipStatus> {
    return this.socialService.getRelationshipStatus(user.sub, targetId);
  }

  async getSocialCounts(user: JwtPayload): Promise<SocialCounts> {
    return this.socialService.getSocialCounts(user.sub);
  }
}
