export const QUIZ_DIFFICULTIES = ['easy', 'medium', 'hard'] as const;

export type QuizDifficulty = (typeof QUIZ_DIFFICULTIES)[number];

export type QuizVersionStatus = 'draft' | 'published' | 'archived';
