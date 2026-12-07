import { Inject, Injectable } from '@nestjs/common';

import { and, eq, isNull, max, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { users, userSessions } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import { USER_IDENTITY_COLUMNS } from './user.types';

import type { DrizzleDB } from '@/core/database/database.module';
import type { UserRole } from '@/common/types/user-role.type';
import type { UserIdentityRow, UserWithPasswordRow } from './user.types';

@Injectable()
export class UserIdentityRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findActiveIdentityByEmail(email: string): Promise<{
    userId: string;
    username: string;
    email: string;
    isVerified: boolean;
    role: UserRole;
  } | null> {
    const [user] = await this.db
      .select({
        userId: users.userId,
        username: users.username,
        email: users.email,
        isVerified: users.isVerified,
        role: users.role,
      })
      .from(users)
      .where(and(notDeleted(users.deletedAt), eq(users.email, email.toLowerCase())))
      .limit(1);

    return user ?? null;
  }

  async findActiveUserProfile(userId: string): Promise<{
    userId: string;
    username: string;
    email: string;
    role: UserRole;
    isVerified: boolean;
  } | null> {
    const [user] = await this.db
      .select({
        userId: users.userId,
        username: users.username,
        email: users.email,
        role: users.role,
        isVerified: users.isVerified,
      })
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    return user ?? null;
  }

  async findActiveUserCredentialsById(userId: string): Promise<{
    userId: string;
    email: string;
    passwordHash: string;
  } | null> {
    const [user] = await this.db
      .select({
        userId: users.userId,
        email: users.email,
        passwordHash: users.passwordHash,
      })
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    return user ?? null;
  }

  async findActiveByEmailWithPassword(email: string): Promise<UserWithPasswordRow | null> {
    const [foundUser] = await this.db
      .select({
        ...USER_IDENTITY_COLUMNS,
        passwordHash: users.passwordHash,
        isVerified: users.isVerified,
      })
      .from(users)
      .where(and(notDeleted(users.deletedAt), eq(users.email, email)))
      .limit(1);

    return foundUser ?? null;
  }

  async findActiveIdentityById(userId: string): Promise<UserIdentityRow | null> {
    const [user] = await this.db
      .select(USER_IDENTITY_COLUMNS)
      .from(users)
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .limit(1);

    return user ?? null;
  }

  async isEmailAvailable(email: string): Promise<boolean> {
    const result = await this.db
      .select({ userId: users.userId })
      .from(users)
      .where(and(notDeleted(users.deletedAt), eq(users.email, email)))
      .limit(1);

    return (result?.length ?? 0) === 0;
  }

  async isUsernameAvailable(username: string): Promise<boolean> {
    const result = await this.db
      .select({ userId: users.userId })
      .from(users)
      .where(and(notDeleted(users.deletedAt), eq(users.username, username)))
      .limit(1);

    return (result?.length ?? 0) === 0;
  }

  async getSecurityMetadata(userId: string): Promise<{
    emailVerified: boolean;
    lastPasswordChangedAt: string | null;
    lastLoginAt: string | null;
    activeSessionCount: number;
  } | null> {
    const nowIso = new Date().toISOString();

    const [metadata] = await this.db
      .select({
        emailVerified: users.isVerified,
        lastPasswordChangedAt: users.passwordChangedAt,
        lastLoginAt: max(userSessions.lastUsedAt),
        activeSessionCount: sql<number>`count(${userSessions.sessionId})::int`,
      })
      .from(users)
      .leftJoin(
        userSessions,
        and(
          eq(userSessions.userId, users.userId),
          isNull(userSessions.revokedAt),
          sql`${userSessions.expiresAt} > ${nowIso}`,
        ),
      )
      .where(and(eq(users.userId, userId), notDeleted(users.deletedAt)))
      .groupBy(users.userId, users.isVerified, users.passwordChangedAt)
      .limit(1);

    if (!metadata) {
      return null;
    }

    return {
      emailVerified: metadata.emailVerified,
      lastPasswordChangedAt: metadata.lastPasswordChangedAt ?? null,
      lastLoginAt: metadata.lastLoginAt ?? null,
      activeSessionCount: Number(metadata.activeSessionCount ?? 0),
    };
  }
}
