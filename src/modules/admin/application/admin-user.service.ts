import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import * as bcrypt from 'bcrypt';
import { and, asc, desc, eq, ilike, isNull, or, sql } from 'drizzle-orm';

import { authSecurityConfig } from '@/core/config';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import { userProfiles, userProfileSettings, users } from '@/core/database/schema';

import { AuditLogService } from '@/common/audit/audit-log.service';
import { activeCurrentStreakSql } from '@/common/database/streak.helper';
import { USER_ROLES } from '@/common/types/user-role.type';
import { isPostgresUniqueViolation } from '@/common/utils/db-error.util';
import { escapeLikePattern } from '@/common/utils/sql.util';

import { SessionService } from '@/modules/auth/domain/session.service';

import type { AuthSecurityConfig } from '@/core/config';
import type { DrizzleDB } from '@/core/database/database.module';
import type { UserRole } from '@/common/types/user-role.type';
import type { AdminCreateUserDto } from '../dto/admin-create-user.dto';
import type {
  AdminUserRoleItemDto,
  AdminUserRoleResponseDto,
} from '../dto/admin-user-role-grant.dto';
import type { AdminUserRowDto } from '../dto/admin-user-row.dto';
import type { AdminUserSearchQueryDto } from '../dto/admin-user-search-query.dto';

const DEFAULT_BCRYPT_ROUNDS = 12;

const USER_ROW_SELECT = {
  userId: users.userId,
  username: users.username,
  email: users.email,
  displayName: userProfiles.displayName,
  avatarUrl: userProfiles.avatarUrl,
  role: users.role,
  isVerified: users.isVerified,
  currentStreak: activeCurrentStreakSql(users.currentStreak, users.lastStreakDay),
  longestStreak: users.longestStreak,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  deletedAt: users.deletedAt,
};

type SelectedUserRow = {
  userId: string;
  username: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  role: string;
  isVerified: boolean;
  currentStreak: unknown;
  longestStreak: number | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

function isValidUserRole(value: string): value is UserRole {
  return (USER_ROLES as readonly string[]).includes(value);
}

function mapUserRow(row: SelectedUserRow): AdminUserRowDto {
  return {
    userId: row.userId,
    username: row.username,
    email: row.email,
    displayName: row.displayName ?? null,
    avatarUrl: row.avatarUrl ?? null,
    role: row.role as UserRole,
    isVerified: Boolean(row.isVerified),
    currentStreak: Number(row.currentStreak ?? 0),
    longestStreak: Number(row.longestStreak ?? 0),
    xpTotal: 0,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
  };
}

@Injectable()
export class AdminUserService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Optional() private readonly auditLog?: AuditLogService,
    @Optional() private readonly sessionService?: SessionService,
    @Optional()
    @Inject(authSecurityConfig.KEY)
    private readonly authSecurity?: AuthSecurityConfig,
  ) {}

  async searchUsers(query: AdminUserSearchQueryDto): Promise<{
    items: AdminUserRowDto[];
    page: number;
    limit: number;
    total: number;
  }> {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    const offset = (page - 1) * limit;

    const conditions = [isNull(users.deletedAt)];

    if (query.search && query.search.trim().length > 0) {
      const pattern = `%${escapeLikePattern(query.search.trim())}%`;
      const searchCond = or(
        ilike(users.username, pattern),
        ilike(users.email, pattern),
        ilike(userProfiles.displayName, pattern),
      );
      if (searchCond) {
        conditions.push(searchCond);
      }
    }

    if (query.role) {
      conditions.push(eq(users.role, query.role));
    }

    if (query.isVerified !== undefined) {
      conditions.push(eq(users.isVerified, query.isVerified));
    }

    const whereClause = and(...conditions);

    const sortColumn =
      query.sortBy === 'username'
        ? users.username
        : query.sortBy === 'role'
          ? users.role
          : users.createdAt;

    const orderDirection = query.sortOrder === 'asc' ? asc(sortColumn) : desc(sortColumn);

    const [rows, [{ total }]] = await Promise.all([
      this.db
        .select(USER_ROW_SELECT)
        .from(users)
        .leftJoin(userProfiles, eq(userProfiles.userId, users.userId))
        .where(whereClause)
        .orderBy(orderDirection)
        .limit(limit)
        .offset(offset),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(users)
        .leftJoin(userProfiles, eq(userProfiles.userId, users.userId))
        .where(whereClause),
    ]);

    return { items: rows.map(mapUserRow), page, limit, total: Number(total) };
  }

  async getUserById(userId: string): Promise<AdminUserRowDto> {
    const [row] = await this.db
      .select(USER_ROW_SELECT)
      .from(users)
      .leftJoin(userProfiles, eq(userProfiles.userId, users.userId))
      .where(and(eq(users.userId, userId), isNull(users.deletedAt)))
      .limit(1);

    if (!row) {
      throw new NotFoundException(`User with ID ${userId} not found`);
    }

    return mapUserRow(row);
  }

  async createUser(input: AdminCreateUserDto, actorId?: string): Promise<AdminUserRowDto> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedUsername = input.username.trim().toLowerCase();

    const existing = await this.db
      .select({ userId: users.userId })
      .from(users)
      .where(
        and(
          isNull(users.deletedAt),
          or(eq(users.email, normalizedEmail), eq(users.username, normalizedUsername)),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      throw new ConflictException('A user with that username or email address already exists');
    }

    const rounds = this.authSecurity?.bcryptRounds ?? DEFAULT_BCRYPT_ROUNDS;
    const passwordHash = await bcrypt.hash(input.password, rounds);
    const nowIso = new Date().toISOString();
    const role: UserRole = input.role ?? 'user';
    const isVerified = input.isVerified ?? true;

    let result;
    try {
      result = await this.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(users)
          .values({
            username: normalizedUsername,
            email: normalizedEmail,
            passwordHash,
            role,
            isVerified,
            createdAt: nowIso,
            updatedAt: nowIso,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to insert user row');
        }

        await tx.insert(userProfiles).values({
          userId: created.userId,
          displayName: input.displayName?.trim() || null,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        await tx.insert(userProfileSettings).values({
          userId: created.userId,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        return created;
      });
    } catch (error) {
      if (isPostgresUniqueViolation(error)) {
        throw new ConflictException('A user with that username or email address already exists');
      }
      throw error;
    }

    await this.auditLog?.record({
      eventType: 'admin.user.created',
      domain: 'user',
      action: 'admin_create_user',
      actorId,
      subjectUserId: result.userId,
      metadata: { role, isVerified },
    });

    return {
      userId: result.userId,
      username: result.username,
      email: result.email,
      displayName: input.displayName?.trim() || null,
      avatarUrl: null,
      role: result.role as UserRole,
      isVerified: Boolean(result.isVerified),
      currentStreak: 0,
      longestStreak: 0,
      xpTotal: 0,
      createdAt: result.createdAt,
      updatedAt: result.updatedAt,
      deletedAt: null,
    };
  }

  async updateUserRole(
    actorId: string,
    targetUserId: string,
    newRole: UserRole,
  ): Promise<AdminUserRowDto> {
    if (actorId === targetUserId && newRole !== 'admin') {
      throw new ForbiddenException('Cannot revoke admin role from your own account');
    }

    const user = await this.getUserById(targetUserId);
    const nowIso = new Date().toISOString();

    await this.db
      .update(users)
      .set({
        role: newRole,
        updatedAt: nowIso,
      })
      .where(and(eq(users.userId, targetUserId), isNull(users.deletedAt)));

    if (user.role !== newRole) {
      await this.sessionService?.revokeAllActiveSessions(targetUserId);
    }

    await this.auditLog?.record({
      eventType: 'admin.user.role_updated',
      domain: 'user',
      action: 'admin_update_user_role',
      actorId,
      subjectUserId: targetUserId,
      metadata: { previousRole: user.role, newRole },
    });

    return {
      ...user,
      role: newRole,
      updatedAt: nowIso,
    };
  }

  async deleteUser(
    actorId: string,
    targetUserId: string,
  ): Promise<{ success: boolean; userId: string }> {
    if (actorId === targetUserId) {
      throw new ForbiddenException('Cannot delete your own account');
    }

    await this.getUserById(targetUserId);
    const nowIso = new Date().toISOString();

    await this.db
      .update(users)
      .set({
        deletedAt: nowIso,
        updatedAt: nowIso,
      })
      .where(and(eq(users.userId, targetUserId), isNull(users.deletedAt)));

    await this.sessionService?.revokeAllActiveSessions(targetUserId);

    await this.auditLog?.record({
      eventType: 'admin.user.deleted',
      domain: 'user',
      action: 'admin_delete_user',
      actorId,
      subjectUserId: targetUserId,
    });

    return { success: true, userId: targetUserId };
  }

  async getUserRoles(targetUserId: string): Promise<AdminUserRoleItemDto[]> {
    const user = await this.getUserById(targetUserId);

    if (user.role === 'user') {
      return [];
    }

    return [
      {
        role: user.role,
        grantedAt: user.updatedAt,
      },
    ];
  }

  async grantUserRole(
    actorId: string,
    targetUserId: string,
    roleInput: string,
  ): Promise<AdminUserRoleResponseDto> {
    const normalized = roleInput.trim().toLowerCase();
    if (!isValidUserRole(normalized)) {
      throw new BadRequestException(
        `Invalid role "${roleInput}". Allowed roles: ${USER_ROLES.join(', ')}`,
      );
    }

    if (actorId === targetUserId && normalized !== 'admin') {
      throw new ForbiddenException('Cannot demote your own account');
    }

    const user = await this.getUserById(targetUserId);
    const nowIso = new Date().toISOString();

    await this.db
      .update(users)
      .set({
        role: normalized,
        updatedAt: nowIso,
      })
      .where(and(eq(users.userId, targetUserId), isNull(users.deletedAt)));

    if (user.role !== normalized) {
      await this.sessionService?.revokeAllActiveSessions(targetUserId);
    }

    await this.auditLog?.record({
      eventType: 'admin.user.role_granted',
      domain: 'user',
      action: 'admin_grant_user_role',
      actorId,
      subjectUserId: targetUserId,
      metadata: { previousRole: user.role, newRole: normalized },
    });

    return {
      userId: targetUserId,
      role: normalized,
      grantedAt: nowIso,
    };
  }

  async revokeUserRole(
    actorId: string,
    targetUserId: string,
    roleInput: string,
  ): Promise<AdminUserRoleResponseDto> {
    if (actorId === targetUserId) {
      throw new ForbiddenException('Cannot revoke a role from your own account');
    }

    const normalized = roleInput.trim().toLowerCase();
    if (!isValidUserRole(normalized) || normalized === 'user') {
      throw new BadRequestException(
        `Invalid revocable role "${roleInput}". Allowed revocable roles: moderator, admin`,
      );
    }

    const user = await this.getUserById(targetUserId);
    if (user.role !== normalized) {
      throw new NotFoundException(`User ${targetUserId} does not hold role "${normalized}"`);
    }

    const nowIso = new Date().toISOString();

    await this.db
      .update(users)
      .set({
        role: 'user',
        updatedAt: nowIso,
      })
      .where(and(eq(users.userId, targetUserId), isNull(users.deletedAt)));

    await this.sessionService?.revokeAllActiveSessions(targetUserId);

    await this.auditLog?.record({
      eventType: 'admin.user.role_revoked',
      domain: 'user',
      action: 'admin_revoke_user_role',
      actorId,
      subjectUserId: targetUserId,
      metadata: { revokedRole: normalized, newRole: 'user' },
    });

    return {
      userId: targetUserId,
      role: normalized,
      grantedAt: nowIso,
    };
  }
}
