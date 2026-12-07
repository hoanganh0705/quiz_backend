import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { PaginatedResult } from '@/common/responses/paginated-result';
import type {
  Friend,
  FriendLeaderboard,
  FriendRequest,
  SearchableUser,
} from '../../domain/types/social.types';
import type { BlockedUserDto } from '../../dto/response/blocked.dto';
import type { FriendRequestDto } from '../../dto/response/friend.dto';
import type { FriendLeaderboardDto } from '../../dto/response/leaderboard.dto';
import type { MutualFriendsResponseDto } from '../../dto/response/mutual.dto';
import type { RelationshipStatusDto, SocialCountsDto } from '../../dto/response/relationship.dto';

/**
 * Presenter for the social module. Wraps every application-service response in
 * the canonical `{ data, meta.timestamp }` envelope.
 *
 * Endpoints that return 204 No Content (respond / cancel friend request /
 * remove friend / unblock) bypass the presenter entirely.
 */
@Injectable()
export class SocialPresenter {
  private static readonly ok = <T>(payload: T): ApiResponseEnvelope<T> => ApiResponse.ok(payload);

  // Search
  readonly searchUsernameSuggestions = (payload: string[]) => ApiResponse.ok(payload);
  readonly searchUsers = (payload: SearchableUser[]) => ApiResponse.ok(payload);

  // Friend leaderboard
  getFriendLeaderboard(source: FriendLeaderboard): ApiResponseEnvelope<FriendLeaderboardDto> {
    const total = source.totalParticipants;
    const currentUserRank =
      typeof source.currentUserRank === 'number'
        ? {
            rank: source.currentUserRank,
            xp: source.entries.find((e) => e.rank === source.currentUserRank)?.xp ?? 0,
            totalParticipants: total,
          }
        : null;

    return ApiResponse.ok({
      period: source.period,
      entries: source.entries,
      currentUserRank,
      totalParticipants: total,
      staleAt: null,
      isStale: false,
    });
  }

  // Friend requests
  readonly sendFriendRequest = SocialPresenter.ok<FriendRequestDto>;
  readonly getPendingRequests = (payload: FriendRequest[]) => ApiResponse.ok(payload);
  readonly getSentRequests = (payload: FriendRequest[]) => ApiResponse.ok(payload);

  // Friends (cursor paginated)
  readonly getFriends = (payload: PaginatedResult<Friend>) =>
    ApiResponse.page(payload.items, payload.pagination);
  readonly getFriendsOfUser = (payload: PaginatedResult<Friend>) =>
    ApiResponse.page(payload.items, payload.pagination);

  // Block user action returns a confirmation message
  readonly blockUser = (payload: { message: string }) => ApiResponse.created(payload);

  // Blocked users (bare array)
  readonly getBlockedUsers = (payload: BlockedUserDto[]) => ApiResponse.ok(payload);

  // Mutual friends (cursor paginated)
  readonly getMutualFriends = (
    payload: PaginatedResult<MutualFriendsResponseDto['items'][number]>,
  ) => ApiResponse.page(payload.items, payload.pagination);

  // Relationship & counts
  readonly getRelationshipStatus = SocialPresenter.ok<RelationshipStatusDto>;
  readonly getSocialCounts = SocialPresenter.ok<SocialCountsDto>;
}
