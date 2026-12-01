import { and, eq } from 'drizzle-orm';
import { db, type SeedContext } from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { friendships } from '@/core/database/schema';
import { logger } from '../infrastructure/seed-logger';
import type { SeedSummary } from '../infrastructure/types';

export const runSocialSeed = async (): Promise<SeedSummary[]> => {
  const ctx: SeedContext = { nowIso: new Date().toISOString() };
  let insertedFriendships = 0;

  await db.transaction(async (tx) => {
    const lookup = new SeedLookup(tx);

    const learnerId = await lookup.userIdByUsername('learner_user');
    const powerId = await lookup.userIdByUsername('power_user');
    const authorId = await lookup.userIdByUsername('content_author');
    const moderatorId = await lookup.userIdByUsername('community_moderator');
    const adminId = await lookup.userIdByUsername('admin_master');

    // Friendships
    const friendshipPairs = [
      { requesterId: learnerId, addresseeId: powerId, status: 'accepted' as const },
      { requesterId: learnerId, addresseeId: authorId, status: 'accepted' as const },
      { requesterId: moderatorId, addresseeId: learnerId, status: 'pending' as const },
      { requesterId: learnerId, addresseeId: adminId, status: 'pending' as const },
    ];

    for (const pair of friendshipPairs) {
      const [existing] = await tx
        .select({ friendshipId: friendships.friendshipId })
        .from(friendships)
        .where(
          and(
            eq(friendships.requesterId, pair.requesterId),
            eq(friendships.addresseeId, pair.addresseeId),
          ),
        )
        .limit(1);

      if (!existing) {
        await tx.insert(friendships).values({
          requesterId: pair.requesterId,
          addresseeId: pair.addresseeId,
          status: pair.status,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        });
        insertedFriendships++;
      }
    }

    logger.info(`Seeded social domain (friendships: ${insertedFriendships})`);
  });

  return [{ domain: 'friendships', inserted: insertedFriendships, updated: 0, skipped: 0 }];
};
