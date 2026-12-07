import { Inject, Injectable, Optional } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseDomainEventBus } from '@/common/events/base-domain-event-bus';

import type { CommentDomainEventBusPort } from './comment-event-bus.port';
import type {
  CommentCreatedEvent,
  CommentDeletedEvent,
  CommentDomainEvent,
  CommentEditedEvent,
  CommentHiddenEvent,
  CommentMentionedEvent,
  CommentReportedEvent,
  CommentRestoredEvent,
  ReportReviewedEvent,
  VoteCastEvent,
  VoteRemovedEvent,
} from './comment.events';

@Injectable()
export class CommentDomainEventBus
  extends BaseDomainEventBus<CommentDomainEvent>
  implements CommentDomainEventBusPort
{
  constructor(
    @InjectPinoLogger(CommentDomainEventBus.name)
    logger: PinoLogger,
    @Optional()
    @Inject(TracingProvider)
    tracing?: TracingProvider,
  ) {
    super(
      logger,
      {
        logEventName: 'comment_event',
        propagateCorrelationId: true,
      },
      tracing,
    );
  }

  emitCommentCreated(event: CommentCreatedEvent): void {
    this.dispatch(event);
  }

  emitCommentEdited(event: CommentEditedEvent): void {
    this.dispatch(event);
  }

  emitCommentDeleted(event: CommentDeletedEvent): void {
    this.dispatch(event);
  }

  emitCommentHidden(event: CommentHiddenEvent): void {
    this.dispatch(event);
  }

  emitCommentRestored(event: CommentRestoredEvent): void {
    this.dispatch(event);
  }

  emitCommentMentioned(event: CommentMentionedEvent): void {
    this.dispatch(event);
  }

  emitVoteCast(event: VoteCastEvent): void {
    this.dispatch(event);
  }

  emitVoteRemoved(event: VoteRemovedEvent): void {
    this.dispatch(event);
  }

  emitCommentReported(event: CommentReportedEvent): void {
    this.dispatch(event);
  }

  emitReportReviewed(event: ReportReviewedEvent): void {
    this.dispatch(event);
  }
}
