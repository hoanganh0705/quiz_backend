import { EXAMPLE_TIMESTAMP } from './_timestamp';

export const USER_ACTIVITY_EXAMPLE = {
  data: [
    {
      eventId: '7c9e6679-7425-70de-944b-e07fc1f90ae7',
      eventType: 'attempt_completed',
      createdAt: '2026-06-25T10:30:00.000Z',
      metadata: { quizId: '660e8400-e29b-71d4-a716-446655440000', score: 88 },
    },
  ],
  meta: {
    timestamp: EXAMPLE_TIMESTAMP,
    pagination: {
      kind: 'cursor',
      limit: 20,
      hasNextPage: true,
      nextCursor: 'eyJjcmVhdGVkQXQiOiIyMDI2LTAxLTAxVDAwOjAwOjAwWiIsImV2ZW50SWQiOiJ1dWlkIn0',
    },
  },
} as const;
