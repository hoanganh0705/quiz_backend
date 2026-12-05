import { isNull } from 'drizzle-orm';
import {
  logger,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { friendships } from '@/core/database/schema';

export const createSocialDomain = (): SeedDomain => ({
  domain: 'friendships',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);

    const learnerId = await lookup.userIdByUsername('learner_user');
    const powerId = await lookup.userIdByUsername('power_user');
    const authorId = await lookup.userIdByUsername('content_author');
    const moderatorId = await lookup.userIdByUsername('community_moderator');
    const adminId = await lookup.userIdByUsername('admin_master');

    const friendshipPairs = [
      { requesterId: learnerId, addresseeId: powerId, status: 'accepted' as const },
      { requesterId: learnerId, addresseeId: authorId, status: 'accepted' as const },
      { requesterId: moderatorId, addresseeId: learnerId, status: 'pending' as const },
      { requesterId: learnerId, addresseeId: adminId, status: 'pending' as const },
    ];

    const inserted = await tx
      .insert(friendships)
      .values(
        friendshipPairs.map((pair) => ({
          requesterId: pair.requesterId,
          addresseeId: pair.addresseeId,
          status: pair.status,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })),
      )
      .onConflictDoNothing({
        target: [friendships.requesterId, friendships.addresseeId],
        where: isNull(friendships.deletedAt),
      })
      .returning({ friendshipId: friendships.friendshipId });

    const skipped = friendshipPairs.length - inserted.length;
    logger.info(`Seeded social domain (inserted=${inserted.length}, skipped=${skipped})`);

    return [{ domain: 'friendships', inserted: inserted.length, updated: 0, skipped }];
  },
});
