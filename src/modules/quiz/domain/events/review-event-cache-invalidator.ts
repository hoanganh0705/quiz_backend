import { forwardRef, Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { REVIEW_DOMAIN_EVENT_BUS } from '@/modules/review/domain/events';

import { QuizCacheService } from '../../application/quiz-cache.service';

import type {
  PublishedReviewDomainEvent,
  ReviewDomainEventBusPort,
} from '@/modules/review/domain/events';

@Injectable()
export class ReviewEventCacheInvalidator implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(forwardRef(() => REVIEW_DOMAIN_EVENT_BUS))
    private readonly reviewEventBus: ReviewDomainEventBusPort,
    private readonly quizCache: QuizCacheService,
    @InjectPinoLogger(ReviewEventCacheInvalidator.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.reviewEventBus.subscribe((event: PublishedReviewDomainEvent) => {
      void this.handleEvent(event);
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async handleEvent(event: PublishedReviewDomainEvent): Promise<void> {
    try {
      const quizId = event.payload.quizId;
      await Promise.all([
        this.quizCache.invalidateStats(quizId),
        this.quizCache.invalidateAggregate(quizId),
        this.quizCache.invalidateList(),
      ]);
      this.logger.debug({
        event: 'review_event_cache_invalidated',
        eventType: event.eventType,
        quizId,
      });
    } catch (error) {
      this.logger.error({
        event: 'review_event_cache_invalidation_failed',
        eventType: event.eventType,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
