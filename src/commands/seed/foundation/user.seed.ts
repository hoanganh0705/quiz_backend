import { and, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  assertUniqueBy,
  hashPassword,
  normalizeEmail,
  normalizeUsername,
  normalizeUserSeeds,
  recorder,
  requireEnv,
  type RawUserSeed,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
  type UserSeedProfile,
} from '../infrastructure';
import { users } from '@/core/database/schema';

export const USER_SEED_PROFILES: readonly UserSeedProfile[] = [
  {
    email: 'admin@quiz.local',
    username: 'admin_master',
    passwordEnvVar: 'SEED_ADMIN_PASSWORD',
    role: 'admin',
    displayName: 'Quiz Admin',
    bio: 'Platform administrator account for managing users and content.',
    avatarUrl: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e',
  },
  {
    email: 'moderator@quiz.local',
    username: 'community_moderator',
    passwordEnvVar: 'SEED_MODERATOR_PASSWORD',
    role: 'moderator',
    displayName: 'Quiz Moderator',
    bio: 'Moderator account for reviewing reports and moderating content.',
    avatarUrl: 'https://images.unsplash.com/photo-1547425260-76bcadfb4f2c',
  },
  {
    email: 'author@quiz.local',
    username: 'content_author',
    passwordEnvVar: 'SEED_USER_PASSWORD',
    role: 'user',
    displayName: 'Quiz Author',
    bio: 'Author account for drafting and publishing own quiz content.',
    avatarUrl: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330',
  },
  {
    email: 'user@quiz.local',
    username: 'learner_user',
    passwordEnvVar: 'SEED_USER_PASSWORD',
    role: 'user',
    displayName: 'Learner User',
    bio: 'Standard learner account for attempting quizzes.',
    avatarUrl: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d',
  },
  {
    email: 'power_user@quiz.local',
    username: 'power_user',
    passwordEnvVar: 'SEED_USER_PASSWORD',
    role: 'user',
    displayName: 'Power User',
    bio: 'Active learner who completes many quizzes and earns achievements.',
    avatarUrl: 'https://images.unsplash.com/photo-1531427186611-ecfd6d936c79',
  },
];

const resolveUserSeeds = (): RawUserSeed[] =>
  USER_SEED_PROFILES.map(({ passwordEnvVar, ...profile }) => ({
    ...profile,
    password: requireEnv(passwordEnvVar, 'seeds'),
  }));

export const createUsersDomain = (): SeedDomain => ({
  domain: 'users',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const seeds = normalizeUserSeeds(resolveUserSeeds());
    assertUniqueBy(seeds, (seed) => seed.email, 'email');
    assertUniqueBy(seeds, (seed) => seed.username, 'username');

    const emails = seeds.map((seed) => seed.email);
    const usernames = seeds.map((seed) => seed.username);

    const existingUsers = await tx
      .select({
        userId: users.userId,
        email: users.email,
        username: users.username,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(
        and(
          isNull(users.deletedAt),
          or(inArray(users.email, emails), inArray(users.username, usernames)),
        ),
      );

    const existingByEmail = new Map(existingUsers.map((row) => [normalizeEmail(row.email), row]));
    const existingByUsername = new Map(
      existingUsers.map((row) => [normalizeUsername(row.username), row]),
    );

    const upsertValues = await Promise.all(
      seeds.map(async (seed) => {
        const existingBySeedEmail = existingByEmail.get(seed.email);
        const existingBySeedUsername = existingByUsername.get(seed.username);

        if (
          existingBySeedEmail &&
          existingBySeedUsername &&
          existingBySeedEmail.userId !== existingBySeedUsername.userId
        ) {
          throw new Error(
            `Conflicting seeded user identity for email=${seed.email} username=${seed.username}`,
          );
        }

        const existing = existingBySeedEmail ?? existingBySeedUsername;
        const passwordHash = existing ? existing.passwordHash : await hashPassword(seed.password);

        return {
          email: seed.email,
          username: seed.username,
          passwordHash,
          role: seed.role,
          settings: seed.settings,
          isVerified: true,
          emailVerificationTokenHash: null,
          emailVerificationExpiresAt: null,
          updatedAt: ctx.nowIso,
          emailVerifiedAt: ctx.nowIso,
        };
      }),
    );

    // `setWhere: sql\`true\`` ensures RETURNING includes both inserted and
    // updated rows so SEED_RECORD.md receives complete IDs and timestamps.
    const touchedRows = await tx
      .insert(users)
      .values(upsertValues)
      .onConflictDoUpdate({
        target: users.email,
        targetWhere: isNull(users.deletedAt),
        set: {
          username: sql`excluded.username`,
          role: sql`excluded.role`,
          isVerified: true,
          emailVerificationTokenHash: null,
          emailVerificationExpiresAt: null,
          emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, excluded.email_verified_at)`,
          updatedAt: ctx.nowIso,
        },
        setWhere: sql`true`,
      })
      .returning({
        userId: users.userId,
        username: users.username,
        email: users.email,
        role: users.role,
        isVerified: users.isVerified,
        emailVerifiedAt: users.emailVerifiedAt,
        passwordChangedAt: users.passwordChangedAt,
        currentStreak: users.currentStreak,
        longestStreak: users.longestStreak,
        settings: users.settings,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        inserted: sql<boolean>`xmax = 0`,
      });

    const inserted = touchedRows.filter((row) => row.inserted).length;
    const updated = touchedRows.length - inserted;
    const skipped = seeds.length - touchedRows.length;

    const rowByUsername = new Map(
      touchedRows.map((row) => [normalizeUsername(row.username), row] as const),
    );
    for (const seed of seeds) {
      const row = rowByUsername.get(seed.username);
      recorder.record({
        kind: 'Users',
        id: seed.username,
        fields: {
          username: seed.username,
          email: seed.email,
          password: seed.password,
          role: seed.role,
          displayName: seed.displayName,
          userId: row?.userId ?? '',
          isVerified: row ? String(row.isVerified) : '',
        },
        details: {
          userId: row?.userId ?? null,
          username: seed.username,
          email: seed.email,
          role: seed.role,
          isVerified: row?.isVerified ?? null,
          emailVerifiedAt: row?.emailVerifiedAt ?? null,
          passwordChangedAt: row?.passwordChangedAt ?? null,
          currentStreak: row?.currentStreak ?? 0,
          longestStreak: row?.longestStreak ?? 0,
          profile: {
            displayName: seed.displayName,
            bio: seed.bio,
            avatarUrl: seed.avatarUrl,
          },
          settings: row?.settings ?? {},
          createdAt: row?.createdAt ?? null,
          updatedAt: row?.updatedAt ?? null,
        },
      });
    }

    return [{ domain: 'users', inserted, updated, skipped }];
  },
});
