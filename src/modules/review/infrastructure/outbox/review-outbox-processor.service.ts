import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { asc } from 'drizzle-orm';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { outboxEvents } from '@/core/database/schema';
import { TracingProvider } from '@/core/observability/tracing.provider';

import { BaseOutboxProcessor, type BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import { OutboxPayloadValidationError } from '@/common/outbox/payload-schema';

import {
  REVIEW_DOMAIN_EVENT_BUS,
  ReviewDeletedEvent,
  ReviewHelpfulChangedEvent,
  ReviewSubmittedEvent,
} from '../../domain/events';

import type { DrizzleDB } from '@/core/database/database.module';
import type { ReviewDomainEventBusPort } from '../../domain/events';

export class ReviewOutboxPayloadError extends OutboxPayloadValidationError {
  constructor(message: string) {
    super('review', message);
    this.name = 'ReviewOutboxPayloadError';
  }
}

function readStringField(payload: Record<string, unknown>, key: string): string {
  const val = payload[key];
  return typeof val === 'string' ? val : '';
}

@Injectable()
export class ReviewOutboxProcessorService
  extends BaseOutboxProcessor<BaseOutboxRow>
  implements OnModuleDestroy
{
  protected readonly batchSize = 50;
  protected readonly maxRetries = 5;
  protected readonly baseDelaySeconds = 10;
  protected readonly aggregateType = 'review';
  protected readonly logPrefix = 'review';

  private isShuttingDown = false;

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(REVIEW_DOMAIN_EVENT_BUS)
    private readonly reviewEventBus: ReviewDomainEventBusPort,
    @InjectPinoLogger(ReviewOutboxProcessorService.name)
    private readonly logger: PinoLogger,
    @Optional() tracing?: TracingProvider,
  ) {
    super();
    this.tracing = tracing;
  }

  onModuleDestroy(): void {
    this.isShuttingDown = true;
  }

  async processPendingEvents(): Promise<{ processed: number; failed: number }> {
    if (this.isShuttingDown) {
      return { processed: 0, failed: 0 };
    }
    const result = await this.runProcessPendingEvents(this.db);
    return { processed: result.processed, failed: result.failed };
  }

  protected async dispatch(row: BaseOutboxRow): Promise<void> {
    const payload = row.payload ?? {};
    const quizId = readStringField(payload, 'quizId');
    if (!quizId) {
      throw new ReviewOutboxPayloadError('payload missing quizId');
    }

    switch (row.eventType) {
      case 'review.submitted': {
        const reviewId = readStringField(payload, 'reviewId');
        const userId = readStringField(payload, 'userId');
        const rating = typeof payload['rating'] === 'number' ? payload['rating'] : 0;
        await this.reviewEventBus.dispatchStrict(
          new ReviewSubmittedEvent({
            quizId,
            quizTitle: readStringField(payload, 'quizTitle'),
            quizCreatorId: readStringField(payload, 'quizCreatorId'),
            reviewId,
            userId,
            rating,
          }),
        );
        return;
      }

      case 'review.deleted': {
        const reviewId = readStringField(payload, 'reviewId');
        await this.reviewEventBus.dispatchStrict(
          new ReviewDeletedEvent({
            quizId,
            quizTitle: readStringField(payload, 'quizTitle'),
            quizCreatorId: readStringField(payload, 'quizCreatorId'),
            reviewId,
          }),
        );
        return;
      }

      case 'review.helpful_changed': {
        const reviewId = readStringField(payload, 'reviewId');
        const delta = payload['delta'] === -1 ? -1 : 1;
        await this.reviewEventBus.dispatchStrict(
          new ReviewHelpfulChangedEvent({
            quizId,
            reviewId,
            delta,
          }),
        );
        return;
      }

      default:
        throw new ReviewOutboxPayloadError(`unsupported review eventType: ${row.eventType}`);
    }
  }

  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    if (this.isShuttingDown) {
      return;
    }

    const rows = await this.db
      .select({
        eventId: outboxEvents.eventId,
        eventType: outboxEvents.eventType,
        dlqReason: outboxEvents.dlqReason,
        attemptCount: outboxEvents.attemptCount,
        failedAt: outboxEvents.failedAt,
      })
      .from(outboxEvents)
      .where(this.buildDlqWhere())
      .orderBy(asc(outboxEvents.failedAt))
      .limit(100);

    if (rows.length === 0) {
      return;
    }

    const oldest = rows[0]?.failedAt ?? null;
    this.logger.error({
      event: 'review_outbox_dlq_alert',
      totalDlqEvents: rows.length,
      oldestFailedAt: oldest,
      sampleEventIds: rows.slice(0, 5).map((r) => r.eventId),
    });
  }
}
