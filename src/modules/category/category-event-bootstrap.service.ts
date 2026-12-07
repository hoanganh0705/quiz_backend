import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { CATEGORY_DOMAIN_EVENT_BUS } from '@/modules/category/domain/ports';
import { QUIZ_ANALYTICS_PORT } from '@/modules/quiz/domain/analytics';

import type { CategoryDomainEvent } from '@/modules/category/domain/events/category-domain.events';
import type { CategoryDomainEventBusPort } from '@/modules/category/domain/ports';
import type { QuizAnalyticsPort } from '@/modules/quiz/domain/analytics';

/**
 * Wires CategoryDomainEventBus events to QuizAnalyticsService.
 *
 * This service exists at the application layer to bridge the Category module
 * and the Quiz module without creating a hard dependency between them.
 *
 * On module init, it subscribes to category lifecycle events and triggers
 * analytics recalculation for all quizzes in the affected category.
 */
@Injectable()
export class CategoryEventBootstrapService implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(CATEGORY_DOMAIN_EVENT_BUS)
    private readonly categoryEventBus: CategoryDomainEventBusPort,
    @Inject(QUIZ_ANALYTICS_PORT)
    private readonly quizAnalyticsService: QuizAnalyticsPort,
    @InjectPinoLogger(CategoryEventBootstrapService.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.categoryEventBus.subscribe((event) => {
      this.handleEvent(event);
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private handleEvent(event: CategoryDomainEvent): void {
    const { type, categoryId } = event;

    switch (type) {
      case 'CategoryCreatedEvent':
        this.logger.info({ event: 'category_event_bootstrap_created', categoryId });
        break;
      case 'CategoryUpdatedEvent':
        this.logger.info({ event: 'category_event_bootstrap_updated', categoryId });
        this.invalidateAnalyticsSafely(type, categoryId);
        break;
      case 'CategoryDeletedEvent':
        this.logger.info({ event: 'category_event_bootstrap_deleted', categoryId });
        this.invalidateAnalyticsSafely(type, categoryId);
        break;
      case 'CategoryRestoredEvent':
        this.logger.info({ event: 'category_event_bootstrap_restored', categoryId });
        this.invalidateAnalyticsSafely(type, categoryId);
        break;
    }
  }

  private invalidateAnalyticsSafely(type: CategoryDomainEvent['type'], categoryId: string): void {
    void Promise.resolve(this.quizAnalyticsService.invalidateCategoryAnalytics(categoryId)).catch(
      (error: unknown) => {
        this.logger.error({
          event: 'category_event_bootstrap_handler_failed',
          type,
          categoryId,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }
}
