export const CHAT_THROTTLE_VALUES = {
  listConversations: { limit: 120, ttl: 60_000 },
  startConversation: { limit: 30, ttl: 60_000 },
  listMessages: { limit: 120, ttl: 60_000 },
  sendMessage: { limit: 60, ttl: 60_000 },
  markRead: { limit: 120, ttl: 60_000 },
  deleteMessage: { limit: 30, ttl: 60_000 },
  getUnreadCount: { limit: 120, ttl: 60_000 },
  wsTyping: { limit: 60, ttl: 60_000 },
  wsPresenceSync: { limit: 20, ttl: 60_000 },
} as const;

export type ChatThrottleConfig = typeof CHAT_THROTTLE_VALUES;
