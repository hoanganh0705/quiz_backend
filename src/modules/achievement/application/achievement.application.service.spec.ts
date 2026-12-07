import { UserNotFoundError, UserProfilePrivateError } from '@/modules/user/domain/errors';

import { AchievementApplicationService } from './achievement.application.service';
import { AchievementUserNotFoundError } from '../domain/errors';

import type { AuditLogService } from '@/common/audit/audit-log.service';
import type { UserDomainService } from '@/modules/user/domain/user.service';
import type { AchievementRepositoryPort } from '../domain/ports/achievement-repository.port';
import type { BadgeRevocationService } from '../domain/services';
import type { ScheduledEvaluationService } from '../infrastructure/scheduled/scheduled-evaluation.service';
import type { AchievementHistoryService } from './achievement-history.service';

function createFakeLogger() {
  return {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as const;
}

describe('AchievementApplicationService', () => {
  let historyService: jest.Mocked<AchievementHistoryService>;
  let revocationService: jest.Mocked<BadgeRevocationService>;
  let userDomainService: jest.Mocked<UserDomainService>;
  let scheduledEval: jest.Mocked<ScheduledEvaluationService>;
  let repo: jest.Mocked<AchievementRepositoryPort>;
  let auditLog: jest.Mocked<AuditLogService>;
  let service: AchievementApplicationService;

  beforeEach(() => {
    historyService = {
      getUserHistory: jest.fn(),
    } as unknown as jest.Mocked<AchievementHistoryService>;
    revocationService = {
      revokeBadge: jest.fn(),
    } as unknown as jest.Mocked<BadgeRevocationService>;
    userDomainService = {
      getMe: jest.fn().mockResolvedValue({ userId: 'target-user' }),
      assertProfileVisible: jest.fn().mockResolvedValue(undefined),
      assertPrivacyFlag: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<UserDomainService>;
    scheduledEval = {
      reevaluateUserBadges: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<ScheduledEvaluationService>;
    repo = {
      getPublicAchievementProfile: jest.fn().mockResolvedValue({
        userId: 'target-user',
        totalBadges: 2,
        rareBadges: 1,
        highestRank: 5,
        featuredBadges: [],
      }),
      getBadgeCatalog: jest.fn().mockResolvedValue({ data: [], total: 0 }),
    } as unknown as jest.Mocked<AchievementRepositoryPort>;
    auditLog = {
      record: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<AuditLogService>;

    service = new AchievementApplicationService(
      historyService,
      revocationService,
      userDomainService,
      scheduledEval,
      repo,
      auditLog,
      createFakeLogger() as never,
    );
  });

  it('enforces showAchievements privacy flag on getPublicAchievementProfile', async () => {
    userDomainService.assertPrivacyFlag.mockRejectedValue(
      new UserProfilePrivateError('target-user'),
    );

    await expect(
      service.getPublicAchievementProfile('target-user', 'viewer-user'),
    ).rejects.toBeInstanceOf(UserProfilePrivateError);

    expect(userDomainService.assertPrivacyFlag).toHaveBeenCalledWith(
      'target-user',
      'viewer-user',
      'showAchievements',
    );
    expect(repo.getPublicAchievementProfile).not.toHaveBeenCalled();
  });

  it('maps UserNotFoundError to AchievementUserNotFoundError but propagates infra errors', async () => {
    userDomainService.getMe.mockRejectedValueOnce(new UserNotFoundError());
    await expect(
      service.getPublicAchievementProfile('missing-user', 'viewer-user'),
    ).rejects.toBeInstanceOf(AchievementUserNotFoundError);

    userDomainService.getMe.mockRejectedValueOnce(new Error('db connection lost'));
    await expect(service.getPublicAchievementProfile('target-user', 'viewer-user')).rejects.toThrow(
      'db connection lost',
    );
  });

  it('defaults badge catalog pagination to limit=20, offset=0', async () => {
    const result = await service.getBadgeCatalog();
    expect(repo.getBadgeCatalog).toHaveBeenCalledWith({ limit: 20, offset: 0 });
    expect(result.limit).toBe(20);
    expect(result.offset).toBe(0);
  });

  it('records an audit log when admin reevaluates user badges', async () => {
    scheduledEval.reevaluateUserBadges.mockResolvedValue([
      { badgeId: 'b1', slug: 'rank-1', userId: 'target-user', awarded: true },
    ]);

    const res = await service.reevaluateUserForController('target-user', 'admin-1');
    expect(res.awarded).toBe(1);
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'achievement.reevaluated',
        actorId: 'admin-1',
        subjectUserId: 'target-user',
      }),
    );
  });
});
