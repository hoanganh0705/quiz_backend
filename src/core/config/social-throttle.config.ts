export const SOCIAL_THROTTLE_VALUES = {
  sendFriendRequest: { limit: 20, ttl: 60_000 },
  respondFriendRequest: { limit: 20, ttl: 60_000 },
  cancelFriendRequest: { limit: 20, ttl: 60_000 },
  removeFriend: { limit: 10, ttl: 60_000 },
  blockUser: { limit: 10, ttl: 60_000 },
  unblockUser: { limit: 10, ttl: 60_000 },
  searchUsers: { limit: 120, ttl: 60_000 },
  searchUsernameSuggestions: { limit: 120, ttl: 60_000 },
  getFriendLeaderboard: { limit: 60, ttl: 60_000 },
  getPendingRequests: { limit: 60, ttl: 60_000 },
  getSentRequests: { limit: 60, ttl: 60_000 },
  getBlockedUsers: { limit: 60, ttl: 60_000 },
  getRelationshipStatus: { limit: 60, ttl: 60_000 },
  getSocialCounts: { limit: 60, ttl: 60_000 },
  getMutualFriends: { limit: 60, ttl: 60_000 },
  getFriendsOfUser: { limit: 60, ttl: 60_000 },
} as const;

export type SocialThrottleConfig = typeof SOCIAL_THROTTLE_VALUES;
