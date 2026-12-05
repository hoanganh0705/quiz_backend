import { sql } from 'drizzle-orm';
import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { bookmarkCollections, bookmarkedQuizzes } from '@/core/database/schema';

const COLLECTION_SEEDS = [
  {
    name: 'Favorites',
    description: 'My favorite quizzes to revisit.',
    userUsername: 'learner_user',
    quizSlugs: ['javascript-fundamentals', 'system-design-v2'],
  },
  {
    name: 'Study Plan',
    description: 'Quizzes to complete this month.',
    userUsername: 'power_user',
    quizSlugs: ['algorithms-advanced', 'system-design-v2', 'javascript-fundamentals'],
  },
  {
    name: 'Work Progress',
    description: 'Tracking my learning journey.',
    userUsername: 'learner_user',
    quizSlugs: ['javascript-fundamentals'],
  },
] as const;

export { COLLECTION_SEEDS };

export const createBookmarkDomain = (): SeedDomain => ({
  domain: 'bookmarks',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    let collectionsInserted = 0;
    let collectionsUpdated = 0;
    let bookmarksInserted = 0;
    let bookmarksSkipped = 0;

    for (const collection of COLLECTION_SEEDS) {
      const userId = await lookup.userIdByUsername(collection.userUsername);

      const [collectionRow] = await tx
        .insert(bookmarkCollections)
        .values({
          userId,
          name: collection.name,
          description: collection.description,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })
        .onConflictDoUpdate({
          target: [bookmarkCollections.name, bookmarkCollections.userId],
          set: {
            description: collection.description,
            updatedAt: ctx.nowIso,
          },
        })
        .returning({
          collectionId: bookmarkCollections.collectionId,
          inserted: sql<boolean>`xmax = 0`,
        });

      const collectionId = collectionRow.collectionId;
      if (collectionRow.inserted) {
        collectionsInserted += 1;
      } else {
        collectionsUpdated += 1;
      }

      for (const quizSlug of collection.quizSlugs) {
        const quizId = await lookup.quizIdBySlug(quizSlug);
        if (!quizId) {
          logger.warn(`Bookmark seed: quiz "${quizSlug}" not found, skipping`);
          bookmarksSkipped += 1;
          continue;
        }

        const [insertedBookmark] = await tx
          .insert(bookmarkedQuizzes)
          .values({
            collectionId,
            quizId,
            notes: null,
            bookmarkedAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          })
          .onConflictDoNothing({
            target: [bookmarkedQuizzes.collectionId, bookmarkedQuizzes.quizId],
          })
          .returning({
            bookmarkId: bookmarkedQuizzes.bookmarkId,
            collectionId: bookmarkedQuizzes.collectionId,
          });

        if (insertedBookmark) {
          bookmarksInserted += 1;
          logger.info(
            `Bookmarked "${quizSlug}" in "${collection.name}" for ${collection.userUsername}`,
          );
        } else {
          bookmarksSkipped += 1;
        }

        recorder.record({
          kind: 'Bookmarked Quizzes',
          id: `${collection.name}:${quizSlug}`,
          fields: {
            collection: collection.name,
            owner: collection.userUsername,
            quizSlug,
          },
          details: {
            bookmarkId: insertedBookmark?.bookmarkId ?? null,
            collectionId,
            quizId,
            quizSlug,
          },
        });
      }

      recorder.record({
        kind: 'Bookmark Collections',
        id: `${collection.userUsername}:${collection.name}`,
        fields: {
          name: collection.name,
          owner: collection.userUsername,
          quizzes: String(collection.quizSlugs.length),
        },
        details: {
          collectionId,
          userId,
          username: collection.userUsername,
          name: collection.name,
          description: collection.description,
        },
      });
    }

    return [
      {
        domain: 'bookmark_collections',
        inserted: collectionsInserted,
        updated: collectionsUpdated,
        skipped: 0,
      },
      {
        domain: 'bookmarked_quizzes',
        inserted: bookmarksInserted,
        updated: 0,
        skipped: bookmarksSkipped,
      },
    ];
  },
});
