import { Inject, Injectable } from '@nestjs/common';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import { and, eq, ilike, isNull, ne, or } from 'drizzle-orm';
import { userProfiles, users } from '@/core/database/schema';
import type {
  UserSearchPort,
  UserSearchResult,
  UsernameSuggestion,
} from '../../domain/ports/user-search.port';

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class UserSearchAdapter implements UserSearchPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async searchUsers(
    query: string,
    limit: number,
    excludeUserId?: string,
  ): Promise<UserSearchResult[]> {
    const trimmed = query?.trim() ?? '';
    if (trimmed.length < 1) {
      return [];
    }
    const searchPattern = `%${escapeLikePattern(trimmed)}%`;

    const baseConditions = [
      isNull(users.deletedAt),
      or(ilike(users.username, searchPattern), ilike(userProfiles.displayName, searchPattern)),
    ];

    const allConditions = excludeUserId
      ? [...baseConditions, ne(users.userId, excludeUserId)]
      : baseConditions;

    const rows = await this.db
      .select({
        userId: users.userId,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        avatarPublicId: userProfiles.avatarPublicId,
      })
      .from(users)
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(and(...allConditions))
      .limit(limit);

    return rows;
  }

  async searchUsernameSuggestions(query: string, limit: number): Promise<UsernameSuggestion[]> {
    const trimmed = query?.trim() ?? '';
    if (trimmed.length < 1) {
      return [];
    }

    const searchPattern = `${escapeLikePattern(trimmed)}%`;

    const rows = await this.db
      .select({
        userId: users.userId,
        username: users.username,
        displayName: userProfiles.displayName,
        avatarUrl: userProfiles.avatarUrl,
        avatarPublicId: userProfiles.avatarPublicId,
      })
      .from(users)
      .leftJoin(userProfiles, eq(users.userId, userProfiles.userId))
      .where(and(isNull(users.deletedAt), ilike(users.username, searchPattern)))
      .limit(limit);

    return rows;
  }
}
