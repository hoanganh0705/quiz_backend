import { forwardRef, Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { AttemptModule } from '@/modules/attempt/attempt.module';
import { BookmarkModule } from '@/modules/bookmark/bookmark.module';
import { CommentModule } from '@/modules/comment/comment.module';
import { ReviewModule } from '@/modules/review/review.module';
import { UserModule } from '@/modules/user/user.module';

import { QUIZ_LISTING_PORT } from './application/ports/quiz-listing.port';
import { QuizAssetOwnershipGuard } from './application/quiz-asset-ownership.guard';
import { QuizCacheInvalidationHandler } from './application/quiz-cache-invalidation.handler';
import { QuizCacheService } from './application/quiz-cache.service';
import { QuizQuestionApplicationService } from './application/quiz-question.application.service';
import { QuizStatsHistoryService } from './application/quiz-stats-history.service';
import { QuizVersionApplicationService } from './application/quiz-version.application.service';
import { QuizApplicationService } from './application/quiz.application.service';
import {
  METRICS_REPOSITORY_PORT,
  PopularityService,
  QUIZ_ANALYTICS_PORT,
  QUIZ_ANALYTICS_REPOSITORY_PORT,
  QuizAnalyticsService,
  TrendingService,
} from './domain/analytics';
import { AnalyticsEventHandler } from './domain/analytics/analytics-event-handler';
import { QUIZ_RECOMMENDATION_REPOSITORY_PORT } from './domain/analytics/ports/quiz-recommendation.repository-port';
import { BookmarkEventCacheInvalidator } from './domain/events/bookmark-event-cache-invalidator';
import { QuizAttemptEventHandler } from './domain/events/quiz-attempt-event-handler.service';
import { QuizCommentCountUpdater } from './domain/events/quiz-comment-count-updater';
import { QuizDomainEventBootstrapService } from './domain/events/quiz-domain-event-bootstrap.service';
import { QuizDomainEventBus } from './domain/events/quiz-domain.event-bus';
import { ReviewEventCacheInvalidator } from './domain/events/review-event-cache-invalidator';
import { ReviewEventListenerAdapter } from './domain/events/review-event-listener.adapter';
import { QUIZ_DOMAIN_EVENT_BUS } from './domain/ports/quiz-domain-event-bus.port';
import { QUIZ_QUESTION_REPOSITORY_PORT } from './domain/ports/quiz-question-repository.port';
import { QUIZ_REPOSITORY_PORT } from './domain/ports/quiz-repository.port';
import { QUIZ_VERSION_REPOSITORY_PORT } from './domain/ports/quiz-version-repository.port';
import { QuizQuestionService } from './domain/question/quiz-question.service';
import { QuizCommandService } from './domain/quiz/quiz-command.service';
import { QuizQueryService } from './domain/quiz/quiz-query.service';
import { QuizVersionService } from './domain/version/quiz-version.service';
import { MetricsRepository } from './infrastructure/repositories/metrics.repository';
import { QuizAnalyticsRepository } from './infrastructure/repositories/quiz-analytics.repository';
import { QuizQuestionRepository } from './infrastructure/repositories/quiz-question.repository';
import { QuizRecommendationRepository } from './infrastructure/repositories/quiz-recommendation.repository';
import { QuizStatsHistoryRepository } from './infrastructure/repositories/quiz-stats-history.repository';
import { QuizVersionRepository } from './infrastructure/repositories/quiz-version.repository';
import { QuizRepository } from './infrastructure/repositories/quiz.repository';
import { QuizResponseMapper } from './mappers/quiz-response.mapper';
import { AnalyticsSchedulerService } from './scheduler';
import { QuizAdminController } from './transport/controller/quiz-admin.controller';
import { QuizController } from './transport/controller/quiz.controller';
import { QuizPresenter } from './transport/presenters/quiz.presenter';

@Module({
  imports: [
    DatabaseModule,
    forwardRef(() => AttemptModule),
    forwardRef(() => ReviewModule),
    forwardRef(() => BookmarkModule),
    forwardRef(() => CommentModule),
    forwardRef(() => UserModule),
  ],
  providers: [
    // Application Services
    QuizApplicationService,
    QuizVersionApplicationService,
    QuizQuestionApplicationService,
    QuizCacheService,
    QuizCacheInvalidationHandler,
    QuizStatsHistoryService,
    QuizAssetOwnershipGuard,

    // Domain Services
    QuizQueryService,
    QuizCommandService,
    QuizVersionService,
    QuizQuestionService,

    // Analytics Domain Services
    QuizAnalyticsService,
    TrendingService,
    PopularityService,
    AnalyticsSchedulerService,
    AnalyticsEventHandler,

    // Event Bootstrap
    QuizDomainEventBootstrapService,
    QuizAttemptEventHandler,
    ReviewEventListenerAdapter,
    ReviewEventCacheInvalidator,
    BookmarkEventCacheInvalidator,
    QuizCommentCountUpdater,

    // Transport & Mappers
    QuizPresenter,
    QuizResponseMapper,

    // Repository Implementations
    QuizRepository,
    QuizVersionRepository,
    QuizQuestionRepository,
    QuizRecommendationRepository,
    QuizAnalyticsRepository,
    QuizStatsHistoryRepository,
    MetricsRepository,

    // Port → Implementation Bindings
    { provide: QUIZ_REPOSITORY_PORT, useExisting: QuizRepository },
    { provide: QUIZ_VERSION_REPOSITORY_PORT, useExisting: QuizVersionRepository },
    { provide: QUIZ_QUESTION_REPOSITORY_PORT, useExisting: QuizQuestionRepository },
    { provide: QUIZ_DOMAIN_EVENT_BUS, useExisting: QuizDomainEventBus },
    { provide: QUIZ_ANALYTICS_REPOSITORY_PORT, useExisting: QuizAnalyticsRepository },
    { provide: QUIZ_ANALYTICS_PORT, useExisting: QuizAnalyticsService },
    { provide: QUIZ_RECOMMENDATION_REPOSITORY_PORT, useExisting: QuizRecommendationRepository },
    { provide: QUIZ_LISTING_PORT, useExisting: QuizApplicationService },
    { provide: METRICS_REPOSITORY_PORT, useExisting: MetricsRepository },

    // Domain Event Bus
    QuizDomainEventBus,
  ],
  controllers: [QuizController, QuizAdminController],
  exports: [
    QUIZ_REPOSITORY_PORT,
    QUIZ_QUESTION_REPOSITORY_PORT,
    QUIZ_ANALYTICS_PORT,
    QUIZ_LISTING_PORT,
  ],
})
export class QuizModule {}
