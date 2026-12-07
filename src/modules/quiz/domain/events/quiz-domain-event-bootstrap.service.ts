import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { QuizAnalyticsService } from '../analytics/quiz-analytics.service';
import { QUIZ_DOMAIN_EVENT_BUS } from '../ports/quiz-domain-event-bus.port';

import {
  QuizCreatedEvent,
  QuizDeletedEvent,
  QuizUpdatedEvent,
  QuizVersionCreatedEvent,
  QuizVersionPublishedEvent,
} from './quiz-domain.events';

import type { QuizDomainEventBusPort, QuizEventHandler } from '../ports/quiz-domain-event-bus.port';

/**
 * Bootstraps in-process event subscriptions between the quiz domain event bus
 * and downstream analytics handlers.
 */
@Injectable()
export class QuizDomainEventBootstrapService implements OnModuleInit, OnModuleDestroy {
  constructor(
    @Inject(QUIZ_DOMAIN_EVENT_BUS) private readonly eventBus: QuizDomainEventBusPort,
    private readonly quizAnalyticsService: QuizAnalyticsService,
    @InjectPinoLogger(QuizDomainEventBootstrapService.name)
    private readonly logger: PinoLogger,
  ) {}

  private readonly unsubscribers: Array<() => void> = [];

  onModuleInit(): void {
    this.subscribe(this.handleQuizCreated.bind(this));
    this.subscribe(this.handleQuizUpdated.bind(this));
    this.subscribe(this.handleQuizDeleted.bind(this));
    this.subscribe(this.handleQuizVersionCreated.bind(this));
    this.subscribe(this.handleQuizVersionPublished.bind(this));

    this.logger.info({ event: 'quiz_event_subscriptions_initialized' });
  }

  onModuleDestroy(): void {
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;
  }

  private subscribe(handler: QuizEventHandler): void {
    this.unsubscribers.push(this.eventBus.subscribe(handler));
  }

  private handleQuizCreated(event: unknown): void {
    if (!(event instanceof QuizCreatedEvent)) {
      return;
    }

    void this.runStagedAnalyticsRefresh(
      'quiz_created_received',
      event.quizId,
      [
        () => this.quizAnalyticsService.refreshQuizMetrics(event.quizId),
        () => this.quizAnalyticsService.refreshReviewMetrics(event.quizId),
        () => this.quizAnalyticsService.refreshBookmarkMetrics(event.quizId),
      ],
      [
        () => this.quizAnalyticsService.refreshTrendingScore(event.quizId),
        () => this.quizAnalyticsService.refreshPopularityScore(event.quizId),
      ],
    );
  }

  private handleQuizUpdated(event: unknown): void {
    if (!(event instanceof QuizUpdatedEvent)) {
      return;
    }

    void this.runStagedAnalyticsRefresh(
      'quiz_updated_received',
      event.quizId,
      [],
      [
        () => this.quizAnalyticsService.refreshTrendingScore(event.quizId),
        () => this.quizAnalyticsService.refreshPopularityScore(event.quizId),
      ],
    );
  }

  private handleQuizDeleted(event: unknown): void {
    if (!(event instanceof QuizDeletedEvent)) {
      return;
    }

    void this.quizAnalyticsService
      .deleteQuizMetrics(event.quizId)
      .then(() => {
        this.logger.info({
          event: 'quiz_deleted_analytics_removed',
          quizId: event.quizId,
          deletedBy: event.deletedByUserId,
        });
      })
      .catch((error: unknown) => {
        this.logger.error({
          event: 'quiz_deleted_analytics_removal_failed',
          quizId: event.quizId,
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  private handleQuizVersionCreated(event: unknown): void {
    if (!(event instanceof QuizVersionCreatedEvent)) {
      return;
    }

    void this.runStagedAnalyticsRefresh(
      'quiz_version_created_received',
      event.quizId,
      [],
      [
        () => this.quizAnalyticsService.refreshTrendingScore(event.quizId),
        () => this.quizAnalyticsService.refreshPopularityScore(event.quizId),
      ],
    );
  }

  private handleQuizVersionPublished(event: unknown): void {
    if (!(event instanceof QuizVersionPublishedEvent)) {
      return;
    }

    void this.runStagedAnalyticsRefresh(
      'quiz_version_published_received',
      event.quizId,
      [
        () => this.quizAnalyticsService.refreshQuizMetrics(event.quizId),
        () => this.quizAnalyticsService.refreshReviewMetrics(event.quizId),
        () => this.quizAnalyticsService.refreshBookmarkMetrics(event.quizId),
      ],
      [
        () => this.quizAnalyticsService.refreshTrendingScore(event.quizId),
        () => this.quizAnalyticsService.refreshPopularityScore(event.quizId),
      ],
    );
  }

  /**
   * Executes base metric refreshes before derived score refreshes (trending/popularity)
   * so popularity never reads stale `quiz_stats` concurrently with metric writers.
   * Catches and logs all failures to prevent unhandled Promise rejections.
   */
  private async runStagedAnalyticsRefresh(
    eventName: string,
    quizId: string,
    metricTasks: Array<() => Promise<void>>,
    scoreTasks: Array<() => Promise<void>>,
  ): Promise<void> {
    this.logger.debug({ event: eventName, quizId });

    try {
      if (metricTasks.length > 0) {
        await Promise.all(metricTasks.map((task) => task()));
      }
      if (scoreTasks.length > 0) {
        await Promise.all(scoreTasks.map((task) => task()));
      }
    } catch (error) {
      this.logger.error({
        event: 'quiz_domain_event_analytics_refresh_failed',
        sourceEvent: eventName,
        quizId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
