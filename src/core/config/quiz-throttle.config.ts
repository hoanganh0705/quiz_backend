export const QUIZ_THROTTLE_VALUES = {
  createQuestion: { limit: 30, ttl: 60_000 },
  bulkCreateQuestions: { limit: 10, ttl: 60_000 },
  updateQuestion: { limit: 30, ttl: 60_000 },
  deleteQuestion: { limit: 30, ttl: 60_000 },
} as const;

export type QuizThrottleConfig = typeof QUIZ_THROTTLE_VALUES;
