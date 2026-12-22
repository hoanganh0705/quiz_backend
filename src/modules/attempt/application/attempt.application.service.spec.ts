import { VipRequiredPracticeMissedError } from '@/modules/vip/domain/errors/vip-domain.errors';
import { PLAN_LIMITS } from '@/modules/vip/vip.constants';

import { AttemptValidationError } from '../domain/errors';
import { AttemptResponseMapper } from '../mappers/attempt-response.mapper';
import { AttemptApplicationService } from './attempt.application.service';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { EntitlementService } from '@/modules/vip/application/entitlement.service';
import type { AttemptCommandService } from '../domain/attempt-command.service';
import type { AttemptQueryService } from '../domain/attempt-query.service';

const makeEntitlementService = (tier: 'free' | 'vip'): EntitlementService =>
  ({
    getUserEntitlement: jest.fn().mockResolvedValue({
      tier,
      isVip: tier === 'vip',
      vipExpiresAt: tier === 'vip' ? '2026-07-01T00:00:00.000Z' : null,
      daysRemaining: tier === 'vip' ? 30 : 0,
      limits: PLAN_LIMITS[tier],
    }),
  }) as unknown as EntitlementService;

const makeCompletedReviewFixture = () => ({
  attempt: {
    attemptId: 'att-1',
    userId: 'user-1',
    quizVersionId: 'ver-1',
    quizId: 'quiz-1',
    quizTitle: 'Algorithms 101',
    quizSlug: 'algorithms-101',
    versionNumber: 1,
    difficulty: 'medium' as const,
    durationMs: 600_000,
    passingScorePercent: 70,
    contextType: 'solo' as const,
    contextRefId: null,
    status: 'completed' as const,
    scorePercent: '50.00',
    correctCount: 1,
    startedAt: '2026-06-01T10:00:00.000Z',
    finishedAt: '2026-06-01T10:05:00.000Z',
    timeTakenMs: 300_000,
    xpEarned: 100,
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:05:00.000Z',
  },
  answers: [
    {
      attemptAnswerId: 'ans-1',
      attemptId: 'att-1',
      questionId: 'q-1',
      selectedOptionId: 'opt-1-a',
      answeredAt: '2026-06-01T10:01:00.000Z',
      timeTakenMs: 5000,
    },
    {
      attemptAnswerId: 'ans-2',
      attemptId: 'att-1',
      questionId: 'q-2',
      selectedOptionId: 'opt-2-wrong',
      answeredAt: '2026-06-01T10:02:00.000Z',
      timeTakenMs: 8000,
    },
  ],
  questionRows: [
    {
      questionId: 'q-1',
      quizVersionId: 'ver-1',
      position: 1,
      questionText: '2 + 2 = ?',
      imageUrl: null,
      explanation: 'Basic addition',
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      optionId: 'opt-1-a',
      optionPosition: 1,
      optionValue: '4',
      optionIsCorrect: true,
      optionExplanation: 'Correct!',
      optionCreatedAt: '2026-05-01T00:00:00.000Z',
    },
    {
      questionId: 'q-2',
      quizVersionId: 'ver-1',
      position: 2,
      questionText: 'Binary search worst-case complexity?',
      imageUrl: null,
      explanation: 'Halves search space each step',
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      optionId: 'opt-2-wrong',
      optionPosition: 1,
      optionValue: 'O(n)',
      optionIsCorrect: false,
      optionExplanation: 'Linear scan is O(n)',
      optionCreatedAt: '2026-05-01T00:00:00.000Z',
    },
    {
      questionId: 'q-2',
      quizVersionId: 'ver-1',
      position: 2,
      questionText: 'Binary search worst-case complexity?',
      imageUrl: null,
      explanation: 'Halves search space each step',
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      optionId: 'opt-2-right',
      optionPosition: 2,
      optionValue: 'O(log n)',
      optionIsCorrect: true,
      optionExplanation: 'Logarithmic in array length',
      optionCreatedAt: '2026-05-01T00:00:00.000Z',
    },
  ],
});

describe('AttemptApplicationService — VIP History Window & Practice Missed Questions', () => {
  const user: JwtPayload = { sub: 'user-1', role: 'user' };

  it('clamps free user listMyAttempts to a 30-day window and reports hasOlderHistory', async () => {
    const queryService = {
      listMyAttempts: jest.fn().mockResolvedValue([]),
      hasAttemptsBefore: jest.fn().mockResolvedValue(true),
    } as unknown as AttemptQueryService & {
      listMyAttempts: jest.Mock;
      hasAttemptsBefore: jest.Mock;
    };

    const service = new AttemptApplicationService(
      {} as AttemptCommandService,
      queryService,
      new AttemptResponseMapper(),
      makeEntitlementService('free'),
    );

    const res = await service.listMyAttempts(user, {
      limit: 20,
      fromDate: '2020-01-01T00:00:00.000Z',
    });

    expect(res.historyWindowDays).toBe(30);
    expect(res.hasOlderHistory).toBe(true);
    const passedFromDate = (queryService.listMyAttempts.mock.calls[0][1] as { fromDate?: string })
      .fromDate;
    expect(passedFromDate).toBeDefined();
    expect(Date.parse(passedFromDate!)).toBeGreaterThan(Date.parse('2020-01-01T00:00:00.000Z'));
    expect(queryService.hasAttemptsBefore).toHaveBeenCalledTimes(1);
  });

  it('does not clamp VIP user attempt history or stats', async () => {
    const queryService = {
      listMyAttempts: jest.fn().mockResolvedValue([]),
      hasAttemptsBefore: jest.fn(),
      getUserAttemptStats: jest.fn().mockResolvedValue({
        totalAttempts: 12,
        completedAttempts: 10,
        abandonedAttempts: 2,
        averageScore: 84,
        totalTimeTakenMs: 120_000,
        lastAttemptAt: '2026-06-01T10:05:00.000Z',
        favoriteCategory: null,
      }),
    } as unknown as AttemptQueryService & {
      listMyAttempts: jest.Mock;
      hasAttemptsBefore: jest.Mock;
      getUserAttemptStats: jest.Mock;
    };

    const service = new AttemptApplicationService(
      {} as AttemptCommandService,
      queryService,
      new AttemptResponseMapper(),
      makeEntitlementService('vip'),
    );

    const listRes = await service.listMyAttempts(user, {
      limit: 20,
      fromDate: '2020-01-01T00:00:00.000Z',
    });
    expect(listRes.historyWindowDays).toBeNull();
    expect(listRes.hasOlderHistory).toBe(false);
    expect(queryService.hasAttemptsBefore).not.toHaveBeenCalled();

    const statsRes = await service.getMyAttemptStats(user);
    expect(statsRes.historyWindowDays).toBeNull();
    expect(statsRes.hasOlderHistory).toBe(false);
    expect(queryService.getUserAttemptStats).toHaveBeenCalledWith('user-1', undefined);
  });

  it('rejects Practice Missed Questions endpoints for free users with VipRequiredPracticeMissedError', async () => {
    const queryService = {
      getAttemptReview: jest.fn(),
    } as unknown as AttemptQueryService;

    const service = new AttemptApplicationService(
      {} as AttemptCommandService,
      queryService,
      new AttemptResponseMapper(),
      makeEntitlementService('free'),
    );

    await expect(service.getMissedQuestionsForPractice('att-1', user)).rejects.toThrow(
      VipRequiredPracticeMissedError,
    );
    await expect(
      service.checkMissedQuestionAnswer(
        'att-1',
        { questionId: 'q-2', selectedOptionId: 'opt-2-right' },
        user,
      ),
    ).rejects.toThrow(VipRequiredPracticeMissedError);
    expect(queryService.getAttemptReview).not.toHaveBeenCalled();
  });

  it('returns only missed questions without answer keys on GET and grades with explanations on POST for VIP', async () => {
    const queryService = {
      getAttemptReview: jest.fn().mockResolvedValue(makeCompletedReviewFixture()),
    } as unknown as AttemptQueryService;

    const service = new AttemptApplicationService(
      {} as AttemptCommandService,
      queryService,
      new AttemptResponseMapper(),
      makeEntitlementService('vip'),
    );

    const drill = await service.getMissedQuestionsForPractice('att-1', user);
    expect(drill.awardXp).toBe(0);
    expect(drill.totalQuestions).toBe(2);
    expect(drill.totalMissedCount).toBe(1);
    expect(drill.questions).toHaveLength(1);
    expect(drill.questions[0].questionId).toBe('q-2');
    expect(drill.questions[0].previousSelectedOptionId).toBe('opt-2-wrong');
    expect('isCorrect' in drill.questions[0].options[0]).toBe(false);

    const checked = await service.checkMissedQuestionAnswer(
      'att-1',
      { questionId: 'q-2', selectedOptionId: 'opt-2-right' },
      user,
    );
    expect(checked.isCorrect).toBe(true);
    expect(checked.correctOptionId).toBe('opt-2-right');
    expect(checked.questionExplanation).toBe('Halves search space each step');
    expect(checked.optionExplanations).toHaveLength(2);

    await expect(
      service.checkMissedQuestionAnswer(
        'att-1',
        { questionId: 'q-1', selectedOptionId: 'opt-1-a' },
        user,
      ),
    ).rejects.toThrow(AttemptValidationError);
  });
});
