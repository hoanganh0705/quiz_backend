import { EXAMPLE_TIMESTAMP } from './_timestamp';

export const USER_RANKING_EXAMPLE = {
  data: {
    userId: '550e8400-e29b-71d4-a716-446655440000',
    globalRank: 42,
    totalScore: 15420,
    level: 31,
    updatedAt: '2026-06-25T10:30:00.000Z',
  },
  meta: { timestamp: EXAMPLE_TIMESTAMP },
} as const;

export const USER_ANALYTICS_EXAMPLE = {
  data: {
    userId: '550e8400-e29b-71d4-a716-446655440000',
    summary: { totalAttempts: 420, completedQuizzes: 310, averageScore: 83.5 },
    favoriteCategory: {
      categoryId: '660e8400-e29b-71d4-a716-446655440000',
      name: 'Science',
    },
    favoriteTag: {
      tagId: '770e8400-e29b-71d4-a716-446655440111',
      name: 'Physics',
    },
    lastUpdated: '2026-06-05T01:00:00.000Z',
  },
  meta: { timestamp: EXAMPLE_TIMESTAMP },
} as const;
