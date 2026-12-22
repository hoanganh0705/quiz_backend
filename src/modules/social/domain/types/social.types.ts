export interface Friendship {
  friendshipId: string;
  requesterId: string;
  addresseeId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'blocked';
  createdAt: string;
  updatedAt: string;
}

export interface BlockedUser {
  blockId: string;
  blockerId: string;
  blockedId: string;
  reason: string | null;
  createdAt: string;
  username?: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}

export interface FriendRequest {
  friendshipId: string;
  requesterId: string;
  addresseeId: string;
  requesterUsername: string;
  requesterDisplayName: string | null;
  requesterAvatarUrl: string | null;
  addresseeUsername?: string;
  addresseeDisplayName?: string | null;
  addresseeAvatarUrl?: string | null;
  createdAt: string;
}

export interface Friend {
  friendshipId: string;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  friendSince: string;
}

export interface PaginatedMutualFriendsResult {
  items: Array<{
    userId: string;
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  }>;
  pagination: {
    kind: 'cursor';
    limit: number;
    hasNextPage: boolean;
    nextCursor: string | null;
  };
}

export interface SocialCounts {
  friendCount: number;
  followerCount: number;
  followingCount: number;
}

export interface RankTrendInfo {
  period: 'weekly' | 'monthly' | 'all_time';
  currentRank: number | null;
  previousRank: number | null;
  change: number;
  direction: 'up' | 'down' | 'stable' | 'new';
  currentXp: number;
  previousXp: number | null;
}

export interface RelationshipStatus {
  isFriend: boolean;
  hasPendingRequest: boolean;
  isBlocked: boolean;
  isBlockedBy: boolean;
}

export interface CreateFriendRequestParams {
  addresseeId: string;
}

export interface RespondToFriendRequestParams {
  friendshipId: string;
  accept: boolean;
}

// Canonical type lives in UserModule; re-export here for convenience
export type { UserSearchResult } from '@/modules/user/domain/ports/user-search.port';

/**
 * Extend UserSearchResult with social relationship metadata.
 * Lives in SocialModule because it only makes sense in a social context.
 *
 * The internal storage ID `avatarPublicId` is intentionally NOT
 * exposed on the wire (it would let an attacker probe the
 * storage bucket layout). The service layer derives `avatarUrl`
 * via `StoragePort.deriveUrl(avatarPublicId, ...)` and returns
 * only the resolved URL.
 */
export interface SearchableUser {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  isFriend: boolean;
  hasPendingRequest: boolean;
  isBlocked: boolean;
  isBlockedBy: boolean;
}

export interface FriendRankingEntry {
  rank: number;
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  xp: number;
  friendSince: string;
  weeklyRankTrend: RankTrendInfo | null;
  monthlyRankTrend: RankTrendInfo | null;
}

export interface FriendLeaderboard {
  period: 'weekly' | 'monthly' | 'all_time';
  entries: FriendRankingEntry[];
  currentUserRank: number | null;
  totalParticipants: number;
}

export interface MutualCursorPayload {
  username: string;
}
