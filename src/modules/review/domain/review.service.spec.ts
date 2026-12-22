import { ReviewAdminService } from './review-admin.service';
import { ReviewService } from './review.service';
import {
  ReviewAlreadyReportedError,
  ReviewAttemptRequiredError,
  ReviewConflictError,
  ReviewForbiddenError,
  ReviewNotFoundError,
  ReviewReportInvalidTransitionError,
  ReviewReportNotFoundError,
  ReviewValidationError,
} from './errors';

import type { PinoLogger } from 'nestjs-pino';
import type { DrizzleDB } from '@/core/database/database.module';
import type { AuditLogService } from '@/common/audit/audit-log.service';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { QuizAnalyticsPort } from '@/modules/quiz/domain/analytics';
import type { ReviewDomainEventBusPort } from './events';
import type {
  ReviewOutboxPort,
  ReviewReportRepositoryPort,
  ReviewRepositoryPort,
} from './ports';

const makeLogger = (): PinoLogger =>
  ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) as unknown as PinoLogger;

const authorUser: JwtPayload = { sub: 'author-1', role: 'user', jti: 'j-1' } as JwtPayload;
const otherUser: JwtPayload = { sub: 'other-2', role: 'user', jti: 'j-2' } as JwtPayload;

const visibleQuiz = {
  quizId: 'quiz-1',
  creatorId: 'creator-1',
  title: 'TypeScript Mastery',
  isHidden: false,
  publishedVersionId: 'ver-1',
};

describe('ReviewService (Priority 2 — Attempt Prerequisite, Ownership & Abuse Guards)', () => {
  const buildService = () => {
    const insertedRow = {
      reviewId: 'rev-1',
      quizId: 'quiz-1',
      userId: authorUser.sub,
      rating: 5,
      comment: 'Great quiz',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    };
    const fakeTx = {
      execute: jest.fn().mockResolvedValue(undefined),
      insert: jest.fn(() => ({
        values: jest.fn(() => ({
          returning: jest.fn().mockResolvedValue([insertedRow]),
        })),
      })),
    };
    const db = {
      transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(fakeTx)),
    } as unknown as DrizzleDB;

    const reviewRepository = {
      hasCompletedAttempt: jest.fn().mockResolvedValue(true),
      getReviewByQuizAndUser: jest.fn().mockResolvedValue(null),
      getReviewById: jest.fn(),
      updateReview: jest.fn(),
      softDeleteReviewInTx: jest.fn().mockResolvedValue(true),
      addHelpfulVote: jest.fn(),
      removeHelpfulVote: jest.fn(),
      reviewExistsIncludingDeleted: jest.fn(),
    } as unknown as jest.Mocked<ReviewRepositoryPort>;

    const reportRepository = {
      hasUserReportedReview: jest.fn().mockResolvedValue(false),
      createReport: jest.fn().mockResolvedValue({ reportId: 'rep-1', status: 'open' }),
    } as unknown as jest.Mocked<ReviewReportRepositoryPort>;

    const quizRepository = {
      getActiveQuizRecordById: jest.fn().mockResolvedValue(visibleQuiz),
      getQuizWithPublishedVersionById: jest.fn().mockResolvedValue(visibleQuiz),
    };

    const quizAnalyticsService = {
      getQuizAnalytics: jest.fn(),
    } as unknown as QuizAnalyticsPort;

    const reviewEventBus = {
      dispatchToSubscribers: jest.fn(),
    } as unknown as ReviewDomainEventBusPort;

    const reviewOutbox = {
      scheduleReviewSubmitted: jest.fn().mockResolvedValue(undefined),
      scheduleReviewDeleted: jest.fn().mockResolvedValue(undefined),
      scheduleReviewHelpfulChanged: jest.fn().mockResolvedValue(undefined),
    } as unknown as ReviewOutboxPort;

    const service = new ReviewService(
      db,
      reviewRepository,
      reportRepository,
      quizRepository,
      quizAnalyticsService,
      reviewEventBus,
      reviewOutbox,
      makeLogger(),
    );

    return {
      service,
      db,
      fakeTx,
      reviewRepository,
      reportRepository,
      quizRepository,
      reviewEventBus,
      reviewOutbox,
    };
  };

  describe('createReview', () => {
    it('rejects hidden or unpublished quizzes and enforces the completed-attempt prerequisite', async () => {
      const { service, quizRepository, reviewRepository } = buildService();

      quizRepository.getQuizWithPublishedVersionById.mockResolvedValueOnce({
        ...visibleQuiz,
        isHidden: true,
      });
      await expect(service.createReview('quiz-1', 5, 'Nice', authorUser)).rejects.toThrow(
        ReviewNotFoundError,
      );

      reviewRepository.hasCompletedAttempt.mockResolvedValueOnce(false);
      await expect(service.createReview('quiz-1', 5, 'Nice', authorUser)).rejects.toThrow(
        ReviewAttemptRequiredError,
      );
    });

    it('rejects duplicate review inside advisory lock and maps PG 23505 to ReviewConflictError', async () => {
      const { service, reviewRepository, fakeTx } = buildService();

      reviewRepository.getReviewByQuizAndUser.mockResolvedValueOnce({
        reviewId: 'rev-existing',
      } as never);
      await expect(service.createReview('quiz-1', 5, 'Dup', authorUser)).rejects.toThrow(
        ReviewConflictError,
      );

      fakeTx.insert.mockImplementationOnce(() => {
        throw Object.assign(new Error('unique violation'), {
          code: '23505',
          constraint: 'uq_quiz_reviews_quiz_user',
        });
      });
      await expect(service.createReview('quiz-1', 5, 'Race', authorUser)).rejects.toThrow(
        ReviewConflictError,
      );
    });

    it('creates review and schedules ReviewSubmitted outbox event in the same transaction', async () => {
      const { service, reviewOutbox, fakeTx } = buildService();

      const created = await service.createReview('quiz-1', 5, 'Great quiz', authorUser);

      expect(created.reviewId).toBe('rev-1');
      expect(fakeTx.execute).toHaveBeenCalledTimes(1); // pg_advisory_xact_lock
      expect(reviewOutbox.scheduleReviewSubmitted).toHaveBeenCalledWith(
        expect.objectContaining({ quizId: 'quiz-1', reviewId: 'rev-1', userId: authorUser.sub }),
        fakeTx,
        expect.any(String),
      );
    });
  });

  describe('updateReview & deleteReview ownership and concurrency', () => {
    it('forbids modifying or deleting another user review', async () => {
      const { service, reviewRepository } = buildService();
      reviewRepository.getReviewByQuizAndUser.mockResolvedValue({
        reviewId: 'rev-1',
        quizId: 'quiz-1',
        userId: authorUser.sub,
        rating: 4,
        comment: 'Old',
        updatedAt: '2026-06-01T00:00:00.000Z',
      } as never);

      await expect(
        service.updateReview('quiz-1', 5, { set: 'Hijacked' }, otherUser),
      ).rejects.toThrow(ReviewForbiddenError);

      await expect(service.deleteReview('quiz-1', otherUser)).rejects.toThrow(ReviewForbiddenError);
    });

    it('throws ReviewConflictError on optimistic-lock mismatch and schedules outbox on delete', async () => {
      const { service, reviewRepository, reviewOutbox, fakeTx } = buildService();
      reviewRepository.getReviewByQuizAndUser.mockResolvedValue({
        reviewId: 'rev-1',
        quizId: 'quiz-1',
        userId: authorUser.sub,
        rating: 4,
        comment: 'Old',
        updatedAt: '2026-06-01T00:00:00.000Z',
      } as never);
      reviewRepository.updateReview.mockResolvedValueOnce(null);

      await expect(
        service.updateReview('quiz-1', 5, { set: 'Updated' }, authorUser),
      ).rejects.toThrow(ReviewConflictError);

      await service.deleteReview('quiz-1', authorUser);
      expect(reviewRepository.softDeleteReviewInTx).toHaveBeenCalledWith(
        'rev-1',
        expect.any(String),
        fakeTx,
      );
      expect(reviewOutbox.scheduleReviewDeleted).toHaveBeenCalledWith(
        expect.objectContaining({ quizId: 'quiz-1', reviewId: 'rev-1' }),
        fakeTx,
        expect.any(String),
      );
    });
  });

  describe('self-vote & self-report guards', () => {
    it('blocks self-voting, self-reporting, and duplicate reporting', async () => {
      const { service, reviewRepository, reportRepository } = buildService();
      reviewRepository.getReviewById.mockResolvedValue({
        reviewId: 'rev-1',
        quizId: 'quiz-1',
        userId: authorUser.sub,
      } as never);

      await expect(service.addHelpfulVote('rev-1', authorUser.sub)).rejects.toThrow(
        ReviewValidationError,
      );
      await expect(
        service.reportReview('rev-1', authorUser.sub, 'spam', null),
      ).rejects.toThrow(ReviewValidationError);

      reportRepository.hasUserReportedReview.mockResolvedValueOnce(true);
      await expect(
        service.reportReview('rev-1', otherUser.sub, 'spam', null),
      ).rejects.toThrow(ReviewAlreadyReportedError);
    });
  });
});

describe('ReviewAdminService (Priority 2 — Moderation Transitions & Audit Trail)', () => {
  const buildAdminService = () => {
    const fakeTx = {};
    const db = {
      transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(fakeTx)),
    } as unknown as DrizzleDB;

    const reviewRepository = {
      getReviewById: jest.fn(),
      getQuizIdByReviewIdInTx: jest.fn().mockResolvedValue('quiz-1'),
      softDeleteReviewInTx: jest.fn().mockResolvedValue(true),
    } as unknown as jest.Mocked<ReviewRepositoryPort>;

    const reportRepository = {
      getReportStatus: jest.fn().mockResolvedValue('open'),
      updateReportStatusIfCurrent: jest.fn().mockResolvedValue(true),
      getReportReviewId: jest.fn().mockResolvedValue('rev-1'),
    } as unknown as jest.Mocked<ReviewReportRepositoryPort>;

    const reviewEventBus = {} as ReviewDomainEventBusPort;
    const reviewOutbox = {
      scheduleReviewDeleted: jest.fn().mockResolvedValue(undefined),
    } as unknown as ReviewOutboxPort;
    const quizRepository = {
      getQuizWithPublishedVersionById: jest.fn().mockResolvedValue(visibleQuiz),
    };
    const auditLogService = {
      recordWithExecutor: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;

    const service = new ReviewAdminService(
      db,
      reviewRepository,
      reportRepository,
      reviewEventBus,
      reviewOutbox,
      quizRepository,
      auditLogService,
      makeLogger(),
    );

    return {
      service,
      fakeTx,
      reviewRepository,
      reportRepository,
      reviewOutbox,
      auditLogService,
    };
  };

  it('rejects missing reports, terminal-state transitions, and concurrent CAS races', async () => {
    const { service, reportRepository } = buildAdminService();

    reportRepository.getReportStatus.mockResolvedValueOnce(null);
    await expect(service.updateReportStatus('rep-missing', 'reviewed', 'admin-1')).rejects.toThrow(
      ReviewReportNotFoundError,
    );

    // Terminal state 'dismissed' cannot transition to 'actioned'
    reportRepository.getReportStatus.mockResolvedValueOnce('dismissed');
    await expect(service.updateReportStatus('rep-1', 'actioned', 'admin-1')).rejects.toThrow(
      ReviewReportInvalidTransitionError,
    );

    // Concurrent CAS update lost
    reportRepository.getReportStatus.mockResolvedValueOnce('open');
    reportRepository.updateReportStatusIfCurrent.mockResolvedValueOnce(false);
    await expect(service.updateReportStatus('rep-1', 'reviewed', 'admin-1')).rejects.toThrow(
      ReviewReportInvalidTransitionError,
    );
  });

  it('soft-deletes review, schedules outbox, and writes audit log when transitioning open -> actioned', async () => {
    const { service, fakeTx, reviewRepository, reviewOutbox, auditLogService } = buildAdminService();

    await service.updateReportStatus('rep-1', 'actioned', 'admin-1');

    expect(reviewRepository.softDeleteReviewInTx).toHaveBeenCalledWith(
      'rev-1',
      expect.any(String),
      fakeTx,
    );
    expect(reviewOutbox.scheduleReviewDeleted).toHaveBeenCalledWith(
      expect.objectContaining({ quizId: 'quiz-1', reviewId: 'rev-1' }),
      fakeTx,
      expect.any(String),
    );
    expect(auditLogService.recordWithExecutor).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({
        eventType: 'review.report.status_changed',
        actorId: 'admin-1',
        metadata: expect.objectContaining({
          reportId: 'rep-1',
          previousStatus: 'open',
          newStatus: 'actioned',
          actionedReviewId: 'rev-1',
        }),
      }),
    );
  });

  it('adminDeleteReview atomically soft-deletes, schedules outbox, and records audit log', async () => {
    const { service, fakeTx, reviewRepository, reviewOutbox, auditLogService } = buildAdminService();

    reviewRepository.getReviewById.mockResolvedValueOnce({
      reviewId: 'rev-9',
      quizId: 'quiz-1',
      userId: authorUser.sub,
    } as never);

    await service.adminDeleteReview('rev-9', 'admin-1');

    expect(reviewRepository.softDeleteReviewInTx).toHaveBeenCalledWith(
      'rev-9',
      expect.any(String),
      fakeTx,
    );
    expect(reviewOutbox.scheduleReviewDeleted).toHaveBeenCalledWith(
      expect.objectContaining({ quizId: 'quiz-1', reviewId: 'rev-9' }),
      fakeTx,
      expect.any(String),
    );
    expect(auditLogService.recordWithExecutor).toHaveBeenCalledWith(
      fakeTx,
      expect.objectContaining({
        eventType: 'review.admin.deleted',
        actorId: 'admin-1',
      }),
    );
  });
});
