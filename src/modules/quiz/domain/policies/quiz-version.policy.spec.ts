import {
  QuizForbiddenError,
  QuizQuestionPositionConflictError,
  QuizVersionImmutableError,
} from '../errors';
import { QuizQuestionService } from '../question/quiz-question.service';
import { QuizCommandService } from '../quiz/quiz-command.service';
import { QuizVersionService } from '../version/quiz-version.service';
import { QuizPresenter } from '../../transport/presenters/quiz.presenter';

import { QuizVersionPolicy } from './quiz-version.policy';

import type { UserRole } from '@/common/authorization/permissions';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type {
  QuizQuestionJoinRow,
  QuizQuestionRepositoryPort,
  QuizRepositoryPort,
  QuizVersionDetailRow,
  QuizVersionRepositoryPort,
} from '../ports';
import type { PinoLogger } from 'nestjs-pino';

const makeUser = (sub: string, role: UserRole = 'user'): JwtPayload => ({
  sub,
  email: `${sub}@example.com`,
  role,
});

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('Phase 1 Critical Security & Integrity Fixes', () => {
  describe('Q-01: QuizVersionPolicy IDOR & published version immutability', () => {
    const owner = makeUser('owner-1', 'user');
    const stranger = makeUser('stranger-2', 'user');
    const admin = makeUser('admin-1', 'admin');

    it('blocks non-owners from draft-from-published transition', () => {
      expect(QuizVersionPolicy.getEditTransition('published', false, stranger)).toBe('blocked');
      expect(() => QuizVersionPolicy.assertCanEdit('published', false, stranger)).toThrow(
        QuizForbiddenError,
      );
    });

    it('allows owner and admin to draft-from-published on version metadata edit', () => {
      expect(QuizVersionPolicy.getEditTransition('published', true, owner)).toBe(
        'draft-from-published',
      );
      expect(QuizVersionPolicy.getEditTransition('published', false, admin)).toBe(
        'draft-from-published',
      );
    });

    it('rejects question mutations on published/archived versions even for owner or admin', () => {
      expect(() => QuizVersionPolicy.assertCanAddQuestions('published', true, owner)).toThrow(
        QuizVersionImmutableError,
      );
      expect(() => QuizVersionPolicy.assertCanAddQuestions('published', false, admin)).toThrow(
        QuizVersionImmutableError,
      );
      expect(() => QuizVersionPolicy.assertCanAddQuestions('archived', true, owner)).toThrow(
        QuizVersionImmutableError,
      );
    });

    it('rejects question mutations by non-owners with QuizForbiddenError', () => {
      expect(() => QuizVersionPolicy.assertCanAddQuestions('published', false, stranger)).toThrow(
        QuizForbiddenError,
      );
      expect(() => QuizVersionPolicy.assertCanAddQuestions('draft', false, stranger)).toThrow(
        QuizForbiddenError,
      );
    });

    it('allows question mutations on draft versions for owner and admin', () => {
      expect(() => QuizVersionPolicy.assertCanAddQuestions('draft', true, owner)).not.toThrow();
      expect(() => QuizVersionPolicy.assertCanAddQuestions('draft', false, admin)).not.toThrow();
    });
  });

  describe('Q-02: QuizCommandService preserves categoryId when omitted', () => {
    it('passes categoryId: undefined when omitted on partial updateQuiz', async () => {
      const updateQuizWithLinks = jest.fn().mockResolvedValue({
        quizId: 'q1',
        creatorId: 'owner-1',
      });
      const quizRepository = {
        updateQuizWithLinks,
      } as unknown as QuizRepositoryPort;
      const quizQueryService = {
        getActiveQuizRecordById: jest.fn().mockResolvedValue({
          quizId: 'q1',
          creatorId: 'owner-1',
          slug: 'old-slug',
        }),
      };
      const eventBus = { emitQuizUpdated: jest.fn() };
      const auditLog = { record: jest.fn() };

      const service = new QuizCommandService(
        quizRepository,
        quizQueryService as never,
        eventBus as never,
        auditLog as never,
        makeLogger(),
      );

      await service.updateQuiz('q1', makeUser('owner-1'), { title: 'New Title' });

      expect(updateQuizWithLinks).toHaveBeenCalledWith(
        expect.objectContaining({
          quizId: 'q1',
          categoryId: undefined,
        }),
      );
    });

    it('passes categoryId: null when explicitly clearing categoryId on updateQuiz', async () => {
      const updateQuizWithLinks = jest.fn().mockResolvedValue({
        quizId: 'q1',
        creatorId: 'owner-1',
      });
      const quizRepository = {
        updateQuizWithLinks,
      } as unknown as QuizRepositoryPort;
      const quizQueryService = {
        getActiveQuizRecordById: jest.fn().mockResolvedValue({
          quizId: 'q1',
          creatorId: 'owner-1',
          slug: 'old-slug',
        }),
      };
      const eventBus = { emitQuizUpdated: jest.fn() };
      const auditLog = { record: jest.fn() };

      const service = new QuizCommandService(
        quizRepository,
        quizQueryService as never,
        eventBus as never,
        auditLog as never,
        makeLogger(),
      );

      await service.updateQuiz('q1', makeUser('owner-1'), { categoryId: null });

      expect(updateQuizWithLinks).toHaveBeenCalledWith(
        expect.objectContaining({
          quizId: 'q1',
          categoryId: null,
        }),
      );
    });

    it('does not pass categoryId on adminUpdatePrivilegedFields', async () => {
      const updateQuizWithLinks = jest.fn().mockResolvedValue({
        quizId: '01950000-0000-7000-8000-000000000001',
      });
      const quizRepository = {
        updateQuizWithLinks,
      } as unknown as QuizRepositoryPort;
      const quizQueryService = {
        getActiveQuizRecordById: jest.fn().mockResolvedValue({
          quizId: '01950000-0000-7000-8000-000000000001',
        }),
      };
      const eventBus = { emitQuizUpdated: jest.fn() };
      const auditLog = { record: jest.fn() };

      const service = new QuizCommandService(
        quizRepository,
        quizQueryService as never,
        eventBus as never,
        auditLog as never,
        makeLogger(),
      );

      await service.adminUpdatePrivilegedFields('01950000-0000-7000-8000-000000000001', {
        isFeatured: true,
      });

      const callArg = updateQuizWithLinks.mock.calls[0][0] as Record<string, unknown>;
      expect(callArg.categoryId).toBeUndefined();
    });
  });

  describe('Q-04: Bulk question creation preserves all answer options, conflict 409, and presenter results', () => {
    it('returns all join rows per question and maps position conflict to 409', async () => {
      const joinRows: QuizQuestionJoinRow[] = [
        {
          questionId: 'qq-1',
          quizVersionId: 'v-1',
          position: 1,
          questionText: 'Q1',
          imageUrl: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          optionId: 'opt-1',
          optionPosition: 1,
          optionValue: 'A',
          optionIsCorrect: true,
          optionCreatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          questionId: 'qq-1',
          quizVersionId: 'v-1',
          position: 1,
          questionText: 'Q1',
          imageUrl: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          optionId: 'opt-2',
          optionPosition: 2,
          optionValue: 'B',
          optionIsCorrect: false,
          optionCreatedAt: '2026-01-01T00:00:00.000Z',
        },
      ];

      const questionRepo = {
        createQuestionWithOptions: jest
          .fn()
          .mockResolvedValueOnce({ questionId: 'qq-1' })
          .mockRejectedValueOnce(new QuizQuestionPositionConflictError('Position exists')),
        getQuestionById: jest.fn().mockResolvedValue(joinRows),
      } as unknown as QuizQuestionRepositoryPort;

      const versionRepo = {
        getQuizVersionDetailById: jest.fn().mockResolvedValue({
          quizVersionId: 'v-1',
          quizId: 'q-1',
          status: 'draft',
          quizCreatorId: 'owner-1',
        }),
      } as unknown as QuizVersionRepositoryPort;

      const service = new QuizQuestionService(questionRepo, versionRepo, makeLogger());

      const res = await service.createQuizQuestions('q-1', 'v-1', makeUser('owner-1'), {
        questions: [
          {
            position: 1,
            questionText: 'Q1',
            answerOptions: [
              { position: 1, value: 'A', isCorrect: true },
              { position: 2, value: 'B', isCorrect: false },
            ],
          },
          {
            position: 2,
            questionText: 'Q2',
            answerOptions: [
              { position: 1, value: 'C', isCorrect: true },
              { position: 2, value: 'D', isCorrect: false },
            ],
          },
        ],
      });

      expect(res.questions).toHaveLength(2);
      expect(res.questions.map((r) => r.optionId)).toEqual(['opt-1', 'opt-2']);
      expect(res.rowResults[0]).toMatchObject({ index: 0, status: 201, questionId: 'qq-1' });
      expect(res.rowResults[1]).toMatchObject({
        index: 1,
        status: 409,
        code: 'QUIZ_QUESTION_POSITION_CONFLICT',
        questionId: null,
      });
    });

    it('QuizPresenter.createQuizQuestions preserves results array in envelope', () => {
      const presenter = new QuizPresenter();
      const envelope = presenter.createQuizQuestions({
        questions: [],
        results: [
          {
            index: 0,
            status: 409,
            code: 'QUIZ_QUESTION_POSITION_CONFLICT',
            message: 'dup',
            questionId: null,
          },
        ],
      });

      expect(envelope.data.results).toHaveLength(1);
      expect(envelope.data.results?.[0].status).toBe(409);
    });
  });

  describe('Q-07: publishQuizVersion authorizes before idempotent early-return', () => {
    it('throws QuizForbiddenError when non-owner calls publish on an already-published version', async () => {
      const versionRepo = {
        getQuizVersionDetailById: jest.fn().mockResolvedValue({
          quizVersionId: 'v-1',
          quizId: 'q-1',
          status: 'published',
          quizCreatorId: 'owner-1',
          quizIsVerified: true,
          quizIsHidden: false,
        }),
        getQuizVersionById: jest.fn(),
      } as unknown as QuizVersionRepositoryPort;

      const service = new QuizVersionService(
        versionRepo,
        {} as never,
        {} as never,
        {} as never,
        makeLogger(),
      );

      await expect(
        service.publishQuizVersion('q-1', 'v-1', makeUser('stranger-2')),
      ).rejects.toThrow(QuizForbiddenError);
      expect(versionRepo.getQuizVersionById).not.toHaveBeenCalled();
    });

    it('enforces draft-only & owner-only rules on version deletion and question mutations', async () => {
      const draftVersion: QuizVersionDetailRow = {
        quizVersionId: 'ver-1',
        quizId: 'quiz-1',
        versionNumber: 1,
        status: 'draft',
        difficulty: 'easy',
        durationMs: 60000,
        passingScorePercent: 70,
        rewardXp: 50,
        createdByUserId: 'owner-1',
        createdAt: '2026-01-01T00:00:00Z',
        publishedAt: null,
        archivedAt: null,
        updatedAt: '2026-01-01T00:00:00Z',
        title: 'Test Quiz',
        description: null,
        quizCreatorId: 'owner-1',
        quizIsVerified: true,
        quizIsHidden: false,
      };

      const versionRepo = {
        getQuizVersionDetailById: jest.fn(),
        deleteDraftQuizVersion: jest.fn().mockResolvedValue(true),
      } as unknown as jest.Mocked<QuizVersionRepositoryPort>;

      const questionRepo = {
        getQuestionById: jest.fn(),
        updateQuestionWithOptions: jest.fn().mockResolvedValue(true),
        deleteQuestionAndReindex: jest.fn().mockResolvedValue(true),
      } as unknown as jest.Mocked<QuizQuestionRepositoryPort>;

      const versionService = new QuizVersionService(
        versionRepo,
        questionRepo,
        {} as never,
        {} as never,
        makeLogger(),
      );
      const questionService = new QuizQuestionService(questionRepo, versionRepo, makeLogger());

      // Published version cannot be deleted
      versionRepo.getQuizVersionDetailById.mockResolvedValueOnce({
        ...draftVersion,
        status: 'published',
      });
      await expect(
        versionService.deleteQuizVersion('quiz-1', 'ver-1', makeUser('owner-1')),
      ).rejects.toThrow(QuizVersionImmutableError);

      // Non-owner cannot delete draft version
      versionRepo.getQuizVersionDetailById.mockResolvedValueOnce(draftVersion);
      await expect(
        versionService.deleteQuizVersion('quiz-1', 'ver-1', makeUser('other-2')),
      ).rejects.toThrow(QuizForbiddenError);

      // Owner can delete draft version
      versionRepo.getQuizVersionDetailById.mockResolvedValueOnce(draftVersion);
      await versionService.deleteQuizVersion('quiz-1', 'ver-1', makeUser('owner-1'));
      expect(versionRepo.deleteDraftQuizVersion).toHaveBeenCalledWith({
        quizId: 'quiz-1',
        quizVersionId: 'ver-1',
      });

      // Owner can update and delete-reindex a draft question
      const updatedRow: QuizQuestionJoinRow = {
        questionId: 'q-1',
        quizVersionId: 'ver-1',
        position: 1,
        questionText: 'Updated prompt',
        imageUrl: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        optionId: 'opt-1',
        optionPosition: 1,
        optionValue: 'Answer A',
        optionIsCorrect: true,
        optionCreatedAt: '2026-01-01T00:00:00Z',
      };
      versionRepo.getQuizVersionDetailById.mockResolvedValue(draftVersion);
      questionRepo.getQuestionById
        .mockResolvedValueOnce([updatedRow])
        .mockResolvedValueOnce([updatedRow]);

      const rows = await questionService.updateQuizQuestion(
        'quiz-1',
        'ver-1',
        'q-1',
        makeUser('owner-1'),
        {
          questionText: 'Updated prompt',
          imageUrl: null,
          answerOptions: [
            { position: 1, value: 'Answer A', isCorrect: true },
            { position: 2, value: 'Answer B', isCorrect: false },
          ],
        },
      );
      expect(questionRepo.updateQuestionWithOptions).toHaveBeenCalled();
      expect(rows).toHaveLength(1);

      await questionService.deleteQuizQuestion('quiz-1', 'ver-1', 'q-1', makeUser('owner-1'));
      expect(questionRepo.deleteQuestionAndReindex).toHaveBeenCalledWith(
        expect.objectContaining({ quizVersionId: 'ver-1', questionId: 'q-1' }),
      );
    });
  });
});
