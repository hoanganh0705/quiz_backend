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
        row: { quizId: 'q1', creatorId: 'owner-1' },
        tags: [],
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
        row: { quizId: 'q1', creatorId: 'owner-1' },
        tags: [],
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
        row: { quizId: '01950000-0000-7000-8000-000000000001' },
        tags: [],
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
  });
});
