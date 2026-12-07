import { forwardRef, Inject, Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { COMMENT_DOMAIN_EVENT_BUS } from '@/modules/comment/domain/events/comment-event-bus.port';

import { QuizCacheService } from '../../application/quiz-cache.service';

import type { CommentDomainEventBusPort } from '@/modules/comment/domain/events/comment-event-bus.port';
import type { CommentDomainEvent } from '@/modules/comment/domain/events/comment.events';

@Injectable()
export class QuizCommentCountUpdater implements OnModuleInit, OnModuleDestroy {
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(forwardRef(() => COMMENT_DOMAIN_EVENT_BUS))
    private readonly commentEventBus: CommentDomainEventBusPort,
    private readonly quizCache: QuizCacheService,
    @InjectPinoLogger(QuizCommentCountUpdater.name)
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.commentEventBus.subscribe((event: CommentDomainEvent) => {
      void this.handleEvent(event);
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async handleEvent(event: CommentDomainEvent): Promise<void> {
    const quizId = this.extractQuizId(event);
    if (quizId === null) {
      return;
    }

    try {
      await Promise.all([
        this.quizCache.invalidateStats(quizId),
        this.quizCache.invalidateAggregate(quizId),
      ]);
      this.logger.debug({
        event: 'quiz_comment_event_invalidated_cache',
        eventType: event.eventType,
        quizId,
      });
    } catch (error) {
      this.logger.error({
        event: 'quiz_comment_event_invalidation_failed',
        eventType: event.eventType,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private extractQuizId(event: CommentDomainEvent): string | null {
    return 'quizId' in event && typeof event.quizId === 'string' ? event.quizId : null;
  }
}
