import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';

import { AdminUserService } from './admin-user.service';

import type { DrizzleDB } from '@/core/database/database.module';
import type { AuditLogService } from '@/common/audit/audit-log.service';
import type { SessionService } from '@/modules/auth/domain/session.service';

const makeUserRow = (overrides: Record<string, unknown> = {}) => ({
  userId: 'target-uuid-1',
  username: 'alice',
  email: 'alice@example.com',
  displayName: 'Alice',
  avatarUrl: null,
  role: 'user',
  isVerified: true,
  currentStreak: 0,
  longestStreak: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

function makeMutationDb(existingRow: Record<string, unknown> | null) {
  const updateSet = jest.fn(() => ({
    where: jest.fn().mockResolvedValue(undefined),
  }));
  const db = {
    select: () => {
      const builder = {
        from: () => builder,
        leftJoin: () => builder,
        where: () => builder,
        limit: () => builder,
        then: (onfulfilled?: (value: unknown) => unknown) =>
          Promise.resolve(existingRow ? [existingRow] : []).then(onfulfilled),
      };
      return builder;
    },
    update: jest.fn(() => ({ set: updateSet })),
  } as unknown as DrizzleDB;
  return { db, updateSet };
}

describe('AdminUserService', () => {
  it('clamps limit to 100 on searchUsers', async () => {
    let call = 0;
    const fake = {
      select: () => {
        call += 1;
        const isTotal = call > 1;
        const builder = {
          from: () => builder,
          leftJoin: () => builder,
          where: () => builder,
          orderBy: () => builder,
          limit: () => builder,
          offset: () => builder,
          then: (onfulfilled?: (value: unknown) => unknown) =>
            Promise.resolve(isTotal ? [{ total: 0 }] : []).then(onfulfilled),
        };
        return builder;
      },
    } as unknown as DrizzleDB;

    const service = new AdminUserService(fake);
    const result = await service.searchUsers({ limit: 500 });
    expect(result.limit).toBe(100);
    expect(result.page).toBe(1);
  });

  it('throws ForbiddenException when admin attempts to revoke own admin role', async () => {
    const fake = {} as DrizzleDB;
    const service = new AdminUserService(fake);

    await expect(service.updateUserRole('admin-uuid-1', 'admin-uuid-1', 'user')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws ForbiddenException when admin attempts to delete own account', async () => {
    const fake = {} as DrizzleDB;
    const service = new AdminUserService(fake);

    await expect(service.deleteUser('admin-uuid-1', 'admin-uuid-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws NotFoundException when user does not exist', async () => {
    const { db } = makeMutationDb(null);
    const service = new AdminUserService(db);
    await expect(service.getUserById('missing-uuid')).rejects.toThrow(NotFoundException);
  });

  describe('grantUserRole', () => {
    it('rejects arbitrary non-USER_ROLES strings like "not-admin"', async () => {
      const { db } = makeMutationDb(makeUserRow());
      const service = new AdminUserService(db);

      await expect(service.grantUserRole('admin-1', 'target-uuid-1', 'not-admin')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('revokes sessions and records audit log when granting a valid role', async () => {
      const { db } = makeMutationDb(makeUserRow({ role: 'user' }));
      const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
      const sessionService = { revokeAllActiveSessions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminUserService(
        db,
        auditLog as unknown as AuditLogService,
        sessionService as unknown as SessionService,
      );

      const res = await service.grantUserRole('admin-1', 'target-uuid-1', 'moderator');
      expect(res.role).toBe('moderator');
      expect(sessionService.revokeAllActiveSessions).toHaveBeenCalledWith('target-uuid-1');
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'admin_grant_user_role',
          actorId: 'admin-1',
          subjectUserId: 'target-uuid-1',
        }),
      );
    });
  });

  describe('revokeUserRole', () => {
    it('throws NotFoundException when user does not hold the specified role', async () => {
      const { db } = makeMutationDb(makeUserRow({ role: 'moderator' }));
      const service = new AdminUserService(db);

      await expect(service.revokeUserRole('admin-1', 'target-uuid-1', 'admin')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('demotes to user, revokes sessions, and records audit log when user holds the role', async () => {
      const { db } = makeMutationDb(makeUserRow({ role: 'moderator' }));
      const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
      const sessionService = { revokeAllActiveSessions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminUserService(
        db,
        auditLog as unknown as AuditLogService,
        sessionService as unknown as SessionService,
      );

      await service.revokeUserRole('admin-1', 'target-uuid-1', 'moderator');
      expect(sessionService.revokeAllActiveSessions).toHaveBeenCalledWith('target-uuid-1');
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'admin_revoke_user_role',
          actorId: 'admin-1',
          subjectUserId: 'target-uuid-1',
        }),
      );
    });
  });

  describe('deleteUser', () => {
    it('soft-deletes user, revokes all active sessions, and records audit log', async () => {
      const { db } = makeMutationDb(makeUserRow());
      const auditLog = { record: jest.fn().mockResolvedValue(undefined) };
      const sessionService = { revokeAllActiveSessions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminUserService(
        db,
        auditLog as unknown as AuditLogService,
        sessionService as unknown as SessionService,
      );

      const res = await service.deleteUser('admin-1', 'target-uuid-1');
      expect(res).toEqual({ success: true, userId: 'target-uuid-1' });
      expect(sessionService.revokeAllActiveSessions).toHaveBeenCalledWith('target-uuid-1');
      expect(auditLog.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'admin_delete_user',
          actorId: 'admin-1',
          subjectUserId: 'target-uuid-1',
        }),
      );
    });
  });
});
