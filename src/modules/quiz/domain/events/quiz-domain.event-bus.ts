import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseDomainEventBus } from '@/common/events/base-domain-event-bus';

import { QUIZ_DOMAIN_EVENT_BUS } from '../ports/quiz-domain-event-bus.port';

import type { QuizDomainEventBusPort, QuizEventHandler } from '../ports/quiz-domain-event-bus.port';
import type {
  QuizCreatedEvent,
  QuizDeletedEvent,
  QuizDomainEvent,
  QuizUpdatedEvent,
  QuizVersionCreatedEvent,
  QuizVersionPublishedEvent,
} from './quiz-domain.events';

@Injectable()
export class QuizDomainEventBus
  extends BaseDomainEventBus<unknown>
  implements QuizDomainEventBusPort
{
  constructor(
    @InjectPinoLogger(QuizDomainEventBus.name)
    logger: PinoLogger,
    @Optional()
    @Inject(TracingProvider)
    tracing?: TracingProvider,
  ) {
    super(logger, { logEventName: 'quiz_domain_event', propagateCorrelationId: true }, tracing);
  }

  subscribe(handler: QuizEventHandler): () => void {
    return super.subscribe(handler);
  }

  emit(event: unknown): void {
    this.dispatch(event);
  }

  emitQuizCreated(event: QuizCreatedEvent): void {
    this.dispatch(event);
  }

  emitQuizUpdated(event: QuizUpdatedEvent): void {
    this.dispatch(event);
  }

  emitQuizDeleted(event: QuizDeletedEvent): void {
    this.dispatch(event);
  }

  emitQuizVersionCreated(event: QuizVersionCreatedEvent): void {
    this.dispatch(event);
  }

  emitQuizVersionPublished(event: QuizVersionPublishedEvent): void {
    this.dispatch(event);
  }
}

export { QUIZ_DOMAIN_EVENT_BUS };
export type { QuizDomainEvent };
