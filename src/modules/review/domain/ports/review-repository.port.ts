export type ReviewRow = {
  reviewId: string;
  quizId: string;
  userId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReviewDetailRow = ReviewRow & {
  username: string;
  userAvatarUrl: string | null;
  helpfulCount?: number;
  viewerMarkedHelpful?: boolean;
};

export type ReviewDetailByIdRow = {
  reviewId: string;
  quizId: string;
  quizTitle: string;
  userId: string;
  username: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  helpfulCount?: number;
};

export type MyReviewRow = {
  reviewId: string;
  quizId: string;
  quizTitle: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ReviewCursor = {
  createdAt: string;
  reviewId: string;
};

export type ReviewHelpfulCursor = {
  helpfulCount: number;
  reviewId: string;
};

export type ReviewRatingCursor = {
  rating: number;
  reviewId: string;
};

export type ReviewListCursor = ReviewCursor | ReviewHelpfulCursor | ReviewRatingCursor;

export enum ReviewSort {
  HELPFUL = 'helpful',
  NEWEST = 'newest',
  HIGHEST_RATING = 'highest_rating',
  LOWEST_RATING = 'lowest_rating',
}

export type ReviewStatsRow = {
  averageRating: number;
  totalReviews: number;
  rating1: number;
  rating2: number;
  rating3: number;
  rating4: number;
  rating5: number;
};

export type ReviewDashboardRow = {
  totalReviews: number;
  averageRatingGiven: number;
  favoriteCategory: { categoryId: string; name: string } | null;
  favoriteTag: { tagId: string; name: string } | null;
  lastUpdated: string | null;
};

export interface ReviewRepositoryPort {
  getReviewByQuizAndUser(quizId: string, userId: string, tx?: unknown): Promise<ReviewRow | null>;

  getMyQuizReview(quizId: string, userId: string): Promise<ReviewDetailByIdRow | null>;

  getReviewById(reviewId: string): Promise<ReviewRow | null>;

  findReviewById(reviewId: string): Promise<ReviewDetailByIdRow | null>;

  listReviewsByQuiz(params: {
    quizId: string;
    limit: number;
    cursor?: ReviewListCursor | null;
    rating?: number;
    sort?: ReviewSort;
    viewerId?: string | null;
  }): Promise<ReviewDetailRow[]>;

  listUserReviews(params: {
    userId: string;
    limit: number;
    cursor?: ReviewCursor | null;
  }): Promise<MyReviewRow[]>;

  getQuizReviewStats(quizId: string): Promise<ReviewStatsRow | null>;

  getUserReviewDashboard(userId: string): Promise<ReviewDashboardRow>;

  addHelpfulVote(params: {
    reviewId: string;
    userId: string;
    nowIso: string;
    tx?: unknown;
  }): Promise<{
    inserted: boolean;
    quizId: string | null;
  }>;

  removeHelpfulVote(params: {
    reviewId: string;
    userId: string;
    nowIso: string;
    tx?: unknown;
  }): Promise<{
    removed: boolean;
    quizId: string | null;
  }>;

  createReview(params: {
    quizId: string;
    userId: string;
    rating: number;
    comment: string | null;
    nowIso: string;
  }): Promise<ReviewRow>;

  updateReview(params: {
    reviewId: string;
    rating: number;

    comment?: { set: string | null };
    expectedUpdatedAt?: string;
    nowIso: string;
  }): Promise<ReviewRow | null>;

  softDeleteReview(reviewId: string, nowIso: string): Promise<boolean>;

  softDeleteReviewInTx(reviewId: string, nowIso: string, tx: unknown): Promise<boolean>;

  reviewExistsIncludingDeleted(reviewId: string): Promise<boolean>;

  getQuizIdByReviewIdInTx(reviewId: string, tx: unknown): Promise<string | null>;

  hasCompletedAttempt(quizId: string, userId: string): Promise<boolean>;
}

export const REVIEW_REPOSITORY_PORT = Symbol('REVIEW_REPOSITORY_PORT');
