import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseDomainEventBus } from '@/common/events/base-domain-event-bus';

import type {
  PublishedReviewDomainEvent,
  ReviewDomainEventBusPort,
} from './review-domain-event-bus.port';

@Injectable()
export class ReviewDomainEventBus
  extends BaseDomainEventBus<PublishedReviewDomainEvent>
  implements ReviewDomainEventBusPort
{
  constructor(
    @InjectPinoLogger(ReviewDomainEventBus.name)
    logger: PinoLogger,
    @Optional()
    @Inject(TracingProvider)
    tracing?: TracingProvider,
  ) {
    super(logger, { logEventName: 'review_event' }, tracing);
  }
}
