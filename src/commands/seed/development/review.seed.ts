import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { quizReviews } from '@/core/database/schema';

const REVIEW_SEEDS = [
  {
    userUsername: 'learner_user',
    quizSlug: 'javascript-fundamentals',
    rating: 5,
    comment:
      'Excellent quiz! Great questions that really test your understanding of JavaScript basics.',
  },
  {
    userUsername: 'power_user',
    quizSlug: 'javascript-fundamentals',
    rating: 4,
    comment: 'Good coverage of fundamentals. Some questions felt a bit too straightforward.',
  },
  {
    userUsername: 'power_user',
    quizSlug: 'system-design-v2',
    rating: 5,
    comment:
      'Challenging but fair. The questions cover real-world scenarios you would encounter in system design interviews.',
  },
] as const;

export const createReviewDomain = (): SeedDomain => ({
  domain: 'reviews',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    let inserted = 0;
    let skipped = 0;

    for (const review of REVIEW_SEEDS) {
      const userId = await lookup.userIdByUsername(review.userUsername);
      const quizId = await lookup.quizIdBySlug(review.quizSlug);

      if (!quizId) {
        logger.warn(`Review seed: quiz "${review.quizSlug}" not found, skipping`);
        skipped += 1;
        continue;
      }

      const [touched] = await tx
        .insert(quizReviews)
        .values({
          quizId,
          userId,
          rating: review.rating,
          comment: review.comment,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })
        .onConflictDoNothing()
        .returning({
          quizId: quizReviews.quizId,
          userId: quizReviews.userId,
          rating: quizReviews.rating,
          comment: quizReviews.comment,
          createdAt: quizReviews.createdAt,
          updatedAt: quizReviews.updatedAt,
        });

      if (touched) {
        inserted += 1;
        logger.info(`Review: ${review.userUsername} rated "${review.quizSlug}" ${review.rating}/5`);
      } else {
        skipped += 1;
      }

      recorder.record({
        kind: 'Quiz Reviews',
        id: `${review.userUsername}:${review.quizSlug}`,
        fields: {
          username: review.userUsername,
          quizSlug: review.quizSlug,
          rating: String(review.rating),
          comment: review.comment,
        },
        details: {
          quizId,
          quizSlug: review.quizSlug,
          userId,
          username: review.userUsername,
          rating: review.rating,
          comment: review.comment,
          createdAt: touched?.createdAt ?? null,
          updatedAt: touched?.updatedAt ?? null,
        },
      });
    }

    return [{ domain: 'reviews', inserted, updated: 0, skipped }];
  },
});
