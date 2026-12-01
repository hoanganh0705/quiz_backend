import type { PinoLogger } from 'nestjs-pino';
import { QuizForbiddenError, QuizVersionImmutableError } from '../errors';
import type {
  QuizQuestionJoinRow,
  QuizQuestionRepositoryPort,
  QuizVersionDetailRow,
  QuizVersionRepositoryPort,
} from '../ports';
import type { QuizDomainEventBus } from '../events/quiz-domain.event-bus';
import type { QuizQueryService } from '../quiz/quiz-query.service';
import { QuizQuestionService } from '../question/quiz-question.service';
import { QuizVersionService } from './quiz-version.service';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

const ownerUser = { sub: 'owner-1', username: 'owner', role: 'user' as const };
const otherUser = { sub: 'other-2', username: 'other', role: 'user' as const };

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

describe('QuizVersionService & QuizQuestionService mutations', () => {
  const versionRepo = {
    getQuizVersionDetailById: jest.fn(),
    deleteDraftQuizVersion: jest.fn(),
  } as unknown as jest.Mocked<QuizVersionRepositoryPort>;

  const questionRepo = {
    getQuestionById: jest.fn(),
    updateQuestionWithOptions: jest.fn(),
    deleteQuestionAndReindex: jest.fn(),
  } as unknown as jest.Mocked<QuizQuestionRepositoryPort>;

  const quizQueryService = {} as QuizQueryService;
  const eventBus = {} as QuizDomainEventBus;

  let versionService: QuizVersionService;
  let questionService: QuizQuestionService;

  beforeEach(() => {
    jest.clearAllMocks();
    versionService = new QuizVersionService(
      versionRepo,
      questionRepo,
      quizQueryService,
      eventBus,
      makeLogger(),
    );
    questionService = new QuizQuestionService(questionRepo, versionRepo, makeLogger());
  });

  it('rejects deleting a published quiz version', async () => {
    versionRepo.getQuizVersionDetailById.mockResolvedValue({
      ...draftVersion,
      status: 'published',
    });

    await expect(versionService.deleteQuizVersion('quiz-1', 'ver-1', ownerUser)).rejects.toThrow(
      QuizVersionImmutableError,
    );
  });

  it('forbids deleting another user draft version', async () => {
    versionRepo.getQuizVersionDetailById.mockResolvedValue(draftVersion);

    await expect(versionService.deleteQuizVersion('quiz-1', 'ver-1', otherUser)).rejects.toThrow(
      QuizForbiddenError,
    );
  });

  it('deletes an owned draft version', async () => {
    versionRepo.getQuizVersionDetailById.mockResolvedValue(draftVersion);
    versionRepo.deleteDraftQuizVersion.mockResolvedValue(true);

    await versionService.deleteQuizVersion('quiz-1', 'ver-1', ownerUser);

    expect(versionRepo.deleteDraftQuizVersion).toHaveBeenCalledWith({
      quizId: 'quiz-1',
      quizVersionId: 'ver-1',
    });
  });

  it('updates a draft question and returns refreshed rows', async () => {
    versionRepo.getQuizVersionDetailById.mockResolvedValue(draftVersion);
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
    questionRepo.getQuestionById
      .mockResolvedValueOnce([updatedRow])
      .mockResolvedValueOnce([updatedRow]);
    questionRepo.updateQuestionWithOptions.mockResolvedValue(true);

    const rows = await questionService.updateQuizQuestion('quiz-1', 'ver-1', 'q-1', ownerUser, {
      questionText: 'Updated prompt',
      imageUrl: null,
      answerOptions: [
        { position: 1, value: 'Answer A', isCorrect: true },
        { position: 2, value: 'Answer B', isCorrect: false },
      ],
    });

    expect(questionRepo.updateQuestionWithOptions).toHaveBeenCalled();
    expect(rows).toHaveLength(1);
  });

  it('deletes and reindexes a draft question', async () => {
    versionRepo.getQuizVersionDetailById.mockResolvedValue(draftVersion);
    questionRepo.deleteQuestionAndReindex.mockResolvedValue(true);

    await questionService.deleteQuizQuestion('quiz-1', 'ver-1', 'q-1', ownerUser);

    expect(questionRepo.deleteQuestionAndReindex).toHaveBeenCalledWith(
      expect.objectContaining({
        quizVersionId: 'ver-1',
        questionId: 'q-1',
      }),
    );
  });
});
