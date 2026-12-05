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
import { userProfiles, userProfileSettings } from '@/core/database/schema';
import { USER_SEED_PROFILES } from './user.seed';

export const createUserProfilesDomain = (): SeedDomain => ({
  domain: 'user_profiles',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);

    const profileRows = await Promise.all(
      USER_SEED_PROFILES.map(async (seed) => {
        const userId = await lookup.userIdByUsername(seed.username);
        return { seed, userId };
      }),
    );

    const touchedProfiles = await tx
      .insert(userProfiles)
      .values(
        profileRows.map(({ seed, userId }) => ({
          userId,
          displayName: seed.displayName,
          avatarUrl: seed.avatarUrl,
          bio: seed.bio,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })),
      )
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: {
          displayName: sql`excluded.display_name`,
          avatarUrl: sql`excluded.avatar_url`,
          bio: sql`excluded.bio`,
          updatedAt: ctx.nowIso,
        },
      })
      .returning({
        profileId: userProfiles.profileId,
        userId: userProfiles.userId,
        inserted: sql<boolean>`xmax = 0`,
      });

    const insertedSettings = await tx
      .insert(userProfileSettings)
      .values(
        profileRows.map(({ userId }) => ({
          userId,
          isPublic: true,
          showStatistics: true,
          showAchievements: true,
          showActivity: true,
          showRankImprovement: true,
          showTournamentActivity: true,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        })),
      )
      .onConflictDoNothing({ target: userProfileSettings.userId })
      .returning({ settingsId: userProfileSettings.settingsId });

    const profileByUserId = new Map(touchedProfiles.map((row) => [row.userId, row]));
    for (const { seed, userId } of profileRows) {
      const row = profileByUserId.get(userId);
      recorder.record({
        kind: 'User Profiles',
        id: seed.username,
        fields: {
          username: seed.username,
          displayName: seed.displayName,
          profileId: row?.profileId ?? '',
        },
        details: {
          profileId: row?.profileId ?? null,
          userId,
          username: seed.username,
          displayName: seed.displayName,
          bio: seed.bio,
          avatarUrl: seed.avatarUrl,
          updatedAt: ctx.nowIso,
        },
      });
    }

    const profilesInserted = touchedProfiles.filter((row) => row.inserted).length;
    const profilesUpdated = touchedProfiles.length - profilesInserted;
    const settingsInserted = insertedSettings.length;
    const settingsSkipped = profileRows.length - settingsInserted;

    logger.info(
      `Seeded ${profileRows.length} user profiles (inserted=${profilesInserted}, updated=${profilesUpdated})`,
    );

    return [
      {
        domain: 'user_profiles',
        inserted: profilesInserted,
        updated: profilesUpdated,
        skipped: 0,
      },
      {
        domain: 'user_profile_settings',
        inserted: settingsInserted,
        updated: 0,
        skipped: settingsSkipped,
      },
    ];
  },
});
