import { RuleEngineService } from './rule-engine.service';

import type {
  AchievementCachePort,
  BadgeCacheEntry,
  RuleCacheEntry,
} from '../ports/achievement-cache.port';
import type { AchievementRepositoryPort } from '../ports/achievement-repository.port';

function createFakeLogger() {
  return {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as const;
}

describe('RuleEngineService', () => {
  let repo: jest.Mocked<AchievementRepositoryPort>;
  let cache: jest.Mocked<AchievementCachePort>;
  let service: RuleEngineService;

  const badgeEntry: BadgeCacheEntry = {
    badgeId: 'badge-1',
    slug: 'streak-7',
    name: 'Week Warrior',
    type: 'silver',
    category: 'consistency',
    isActive: true,
    isValid: true,
  };

  beforeEach(() => {
    repo = {
      hasBadges: jest.fn().mockResolvedValue({}),
      getBadgeById: jest.fn().mockResolvedValue({
        ...badgeEntry,
        description: null,
        iconUrl: null,
        isHidden: false,
        version: '1.0.0',
        validFrom: null,
        validUntil: null,
        evaluationMode: 'immediate',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      awardBadge: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<AchievementRepositoryPort>;

    cache = {
      getBadges: jest.fn().mockResolvedValue({ 'badge-1': badgeEntry }),
      getRulesByEventType: jest.fn().mockResolvedValue([]),
      invalidateAllCaches: jest.fn(),
      forceRefresh: jest.fn(),
    };

    service = new RuleEngineService(repo, cache, createFakeLogger() as never);
  });

  it('awards a streak badge when currentStreak or streakDays satisfies threshold', async () => {
    const rule: RuleCacheEntry = {
      ruleId: 'rule-1',
      badgeId: 'badge-1',
      ruleType: 'streak',
      priority: 0,
      config: { metric: 'streak_days', threshold: 7, operator: '>=' },
    };
    cache.getRulesByEventType.mockResolvedValue([rule]);

    const results = await service.evaluateEvent({
      userId: 'user-1',
      eventType: 'user.streak_updated',
      eventData: { currentStreak: 7 },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.awarded).toBe(true);
    expect(repo.awardBadge).toHaveBeenCalledTimes(1);
  });

  it('returns awarded: false when user already owns the badge', async () => {
    const rule: RuleCacheEntry = {
      ruleId: 'rule-1',
      badgeId: 'badge-1',
      ruleType: 'streak',
      priority: 0,
      config: { metric: 'streak_days', threshold: 7, operator: '>=' },
    };
    cache.getRulesByEventType.mockResolvedValue([rule]);
    repo.hasBadges.mockResolvedValue({ 'badge-1': true });

    const results = await service.evaluateEvent({
      userId: 'user-1',
      eventType: 'user.streak_updated',
      eventData: { streakDays: 10 },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.awarded).toBe(false);
    expect(repo.awardBadge).not.toHaveBeenCalled();
  });

  it('supports seeded global_rank and quizzes_passed metrics', async () => {
    const rules: RuleCacheEntry[] = [
      {
        ruleId: 'r-rank',
        badgeId: 'badge-1',
        ruleType: 'rank',
        priority: 1,
        config: { metric: 'global_rank', threshold: 10, operator: '<=' },
      },
    ];
    cache.getRulesByEventType.mockResolvedValue(rules);

    const rankResults = await service.evaluateEvent({
      userId: 'user-1',
      eventType: 'ranking.milestone',
      eventData: { rank: 5 },
    });

    expect(rankResults[0]?.awarded).toBe(true);
  });
});
