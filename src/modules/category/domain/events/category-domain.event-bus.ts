import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseDomainEventBus } from '@/common/events/base-domain-event-bus';

import { CATEGORY_DOMAIN_EVENT_BUS } from '../ports/category-domain-event-bus.port';

import type {
  CategoryDomainEventBusPort,
  CategoryEventPayload,
} from '../ports/category-domain-event-bus.port';
import type { CategoryDomainEvent } from './category-domain.events';

@Injectable()
export class CategoryDomainEventBus
  extends BaseDomainEventBus<CategoryDomainEvent>
  implements CategoryDomainEventBusPort
{
  constructor(
    @InjectPinoLogger(CategoryDomainEventBus.name)
    logger: PinoLogger,
    @Optional()
    @Inject(TracingProvider)
    tracing?: TracingProvider,
  ) {
    super(logger, { logEventName: 'category_event' }, tracing);
  }

  emitCategoryCreated(event: CategoryEventPayload): void {
    this.dispatch({ type: 'CategoryCreatedEvent', ...event });
  }

  emitCategoryUpdated(event: CategoryEventPayload): void {
    this.dispatch({ type: 'CategoryUpdatedEvent', ...event });
  }

  emitCategoryDeleted(event: CategoryEventPayload): void {
    this.dispatch({ type: 'CategoryDeletedEvent', ...event });
  }

  emitCategoryRestored(event: CategoryEventPayload): void {
    this.dispatch({ type: 'CategoryRestoredEvent', ...event });
  }
}

export { CATEGORY_DOMAIN_EVENT_BUS };
