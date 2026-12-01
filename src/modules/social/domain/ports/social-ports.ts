import type {
  Friendship,
  BlockedUser,
  FriendRequest,
  Friend,
  PaginatedMutualFriendsResult,
  SocialCounts,
  RelationshipStatus,
  RespondToFriendRequestParams,
} from '../types/social.types';

export const SOCIAL_REPOSITORY_PORT = Symbol('SOCIAL_REPOSITORY_PORT');

export interface SocialRepositoryPort {
  // Friend Requests
  createFriendRequest(requesterId: string, addresseeId: string): Promise<Friendship>;
  getFriendRequest(friendshipId: string): Promise<Friendship | null>;
  getPendingRequests(addresseeId: string): Promise<FriendRequest[]>;
  getSentRequests(requesterId: string): Promise<FriendRequest[]>;
  respondToFriendRequest(
    params: RespondToFriendRequestParams,
    requesterId: string,
  ): Promise<number>;

  /**
   * Soft-delete a pending friend request by its `friendshipId`.
   * Returns the number of rows updated.
   */
  cancelFriendRequestById(friendshipId: string): Promise<number>;

  // Friends
  getFriends(userId: string, limit: number, cursor?: string | null): Promise<Friend[]>;
  getFriendCount(userId: string): Promise<number>;
  removeFriend(userId: string, friendId: string): Promise<number>;
  findAcceptedFriendship(userId: string, friendId: string): Promise<Friendship | null>;
  getMutualFriends(
    userId: string,
    targetUserId: string,
    cursor?: string | null,
    limit?: number,
  ): Promise<PaginatedMutualFriendsResult>;

  // Blocking
  blockUser(blockerId: string, blockedId: string, reason?: string): Promise<BlockedUser>;
  unblockUser(blockerId: string, blockedId: string): Promise<number>;
  isBlocked(blockerId: string, blockedId: string): Promise<boolean>;
  getBlockedUsers(blockerId: string): Promise<BlockedUser[]>;
  findActiveBlock(blockerId: string, blockedId: string): Promise<BlockedUser | null>;

  // Relationship
  getRelationshipStatus(userId: string, targetId: string): Promise<RelationshipStatus>;
  getRelationshipStatusesBatch(
    userId: string,
    targetIds: string[],
  ): Promise<Map<string, RelationshipStatus>>;
  getSocialCounts(userId: string): Promise<SocialCounts>;
}
