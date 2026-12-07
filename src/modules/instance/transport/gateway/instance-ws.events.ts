/**
 * Canonical WebSocket event names emitted on the `/instances` namespace.
 *
 * All server-to-client events use `snake_case` (Single Source of Truth)
 * matching `quiz_frontend`'s `useInstanceSocket`, `useInstanceGameSocket`,
 * and `useListInstances` hooks.
 */
export const INSTANCE_WS_EVENTS = {
  INSTANCE_CREATED: 'instance_created',
  INSTANCE_STARTED: 'instance_started',
  INSTANCE_CLOSED: 'instance_closed',
  INSTANCE_FINISHED: 'instance_finished',
  INSTANCE_FINAL_LEADERBOARD: 'instance_final_leaderboard',
  INSTANCE_PLAYER_COUNT_UPDATED: 'instance_player_count_updated',
  PLAYER_JOINED: 'player_joined',
  PLAYER_LEFT: 'player_left',
  PLAYER_ATTEMPT_STARTED: 'player_attempt_started',
  PLAYER_ANSWERED: 'player_answered',
  PLAYER_FINISHED: 'player_finished',
  XP_EARNED: 'xp_earned',
  COUNTDOWN_STARTED: 'countdown_started',
  COUNTDOWN_CANCELLED: 'countdown_cancelled',
  COUNTDOWN_COMPLETED: 'countdown_completed',
  QUESTION_REVEALED: 'question_revealed',
  LEADERBOARD_UPDATED: 'leaderboard_updated',
} as const;

export type InstanceWsEventName = (typeof INSTANCE_WS_EVENTS)[keyof typeof INSTANCE_WS_EVENTS];
