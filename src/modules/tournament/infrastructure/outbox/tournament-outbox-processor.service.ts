/**
 * Tournament Outbox Processor Service
 *
 * Background job that reads unprocessed tournament domain events from the
 * outbox table (via `BaseOutboxProcessor` with transactional `FOR UPDATE SKIP LOCKED`
 * + lease bump) and replays them to:
 *   1. The internal tournament event bus (awaited BullMQ enqueue)
 *   2. The shared tournament event bus (cross-module consumers)
 *   3. The external XP event bus for `tournament.won` events
 */

import { Inject, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { TracingProvider } from '@/core/observability/tracing.provider';

import { EXTERNAL_EVENT_BUS_PRODUCER_PORT } from '@/common/events/common-external-event-bus';
import { SHARED_TOURNAMENT_EVENT_BUS } from '@/common/events/tournament-shared-events';
import { correlationIdStorage, createCorrelationId } from '@/common/interceptors/correlation-id';
import { BaseOutboxProcessor } from '@/common/outbox/base-outbox-processor';
import { OutboxPayloadValidationError } from '@/common/outbox/payload-schema';

import {
  TournamentCompletedEvent,
  TournamentJoinedEvent,
  TournamentParticipantWithdrawnEvent,
  TournamentStartingSoonEvent,
  TournamentWonEvent,
} from '../../domain/events';
import { TOURNAMENT_DOMAIN_EVENT_BUS } from '../../domain/ports';
import { computeTournamentXp } from '../../tournament.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  ExternalEventBusProducerPort,
  ExternalXpEarnedEvent,
} from '@/common/events/common-external-event-bus';
import type {
  SharedTournamentDomainEvent,
  SharedTournamentEventBusPort,
} from '@/common/events/tournament-shared-events';
import type { BaseOutboxRow } from '@/common/outbox/base-outbox-processor';
import type { TournamentDomainEvent } from '../../domain/events';
import type { TournamentDomainEventBusPort } from '../../domain/ports';

const TOURNAMENT_OUTBOX_BATCH_SIZE = 100;
const TOURNAMENT_OUTBOX_MAX_RETRIES = 8;
const TOURNAMENT_OUTBOX_BASE_DELAY_SECONDS = 30;

function requireStringField(
  payload: Record<string, unknown>,
  field: string,
  eventType: string,
): string {
  const value = payload[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new OutboxPayloadValidationError(eventType, `missing or invalid string field "${field}"`);
  }
  return value;
}

function requireNumberField(
  payload: Record<string, unknown>,
  field: string,
  eventType: string,
): number {
  const value = payload[field];
  if (typeof value !== 'number' || Number.isNaN(value)) {
    throw new OutboxPayloadValidationError(eventType, `missing or invalid number field "${field}"`);
  }
  return value;
}

@Injectable()
export class TournamentOutboxProcessorService
  extends BaseOutboxProcessor<BaseOutboxRow>
  implements OnModuleInit
{
  protected readonly batchSize = TOURNAMENT_OUTBOX_BATCH_SIZE;
  protected readonly maxRetries = TOURNAMENT_OUTBOX_MAX_RETRIES;
  protected readonly baseDelaySeconds = TOURNAMENT_OUTBOX_BASE_DELAY_SECONDS;
  protected readonly aggregateType = 'tournament';
  protected readonly logPrefix = 'tournament';

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    @Inject(TOURNAMENT_DOMAIN_EVENT_BUS)
    private readonly internalEventBus: TournamentDomainEventBusPort,
    @Inject(SHARED_TOURNAMENT_EVENT_BUS)
    private readonly sharedEventBus: SharedTournamentEventBusPort,
    @Inject(EXTERNAL_EVENT_BUS_PRODUCER_PORT)
    private readonly externalEventBus: ExternalEventBusProducerPort,
    @InjectPinoLogger(TournamentOutboxProcessorService.name)
    private readonly logger: PinoLogger,
    @Optional() tracing?: TracingProvider,
  ) {
    super();
    this.tracing = tracing;
  }

  onModuleInit(): void {
    this.logger.info({ event: 'tournament_outbox_processor_started' });
  }

  async processPendingEvents(): Promise<{ processed: number; failed: number }> {
    const result = await this.runProcessPendingEvents(this.db);

    if (result.processed > 0 || result.failed > 0) {
      this.logger.info({
        event: 'tournament_outbox_processor_completed',
        processed: result.processed,
        failed: result.failed,
        retried: result.retried,
        movedToDlq: result.movedToDlq,
        idempotencyConflicts: result.idempotencyConflicts,
        scannedCount: result.scanned,
      });
    }

    return { processed: result.processed, failed: result.failed };
  }

  @Cron('*/5 * * * *')
  async monitorDeadLetterQueue(): Promise<void> {
    const totalDlqEvents = await this.runMonitorDeadLetterQueue(this.db);
    if (totalDlqEvents > 0) {
      this.logger.error({
        event: 'tournament_outbox_dlq_alert',
        totalDlqEvents,
      });
    }
  }

  protected async dispatch(row: BaseOutboxRow): Promise<void> {
    const domainEvent = this.deserializePayload(row);
    const correlationId = row.correlationId ?? createCorrelationId();

    await correlationIdStorage.run({ correlationId }, async () => {
      await this.internalEventBus.publish(domainEvent);

      const sharedEvent = this.toSharedEvent(domainEvent);
      if (sharedEvent) {
        this.sharedEventBus.publish(sharedEvent);
      }

      if (domainEvent.eventType === 'tournament.won') {
        await this.publishTournamentWonXp(domainEvent, correlationId);
      }
    });
  }

  protected override onIdempotencyConflict(row: BaseOutboxRow): void {
    this.logger.debug({
      event: 'tournament_outbox_event_skipped_idempotent',
      outboxEventId: row.eventId,
      eventType: row.eventType,
    });
  }

  private async publishTournamentWonXp(
    won: TournamentWonEvent,
    correlationId: string,
  ): Promise<void> {
    const xp = computeTournamentXp(won.rank);
    if (xp <= 0) {
      return;
    }

    const xpEvent: ExternalXpEarnedEvent = {
      eventType: 'external.xp.earned',
      userId: won.userId,
      amount: xp,
      source: 'tournament',
      tournamentId: won.tournamentId,
      idempotencyKey: `${won.tournamentId}:${won.userId}:${won.rank}`,
      rank: won.rank,
      correlationId,
      timestamp: won.timestamp,
    };

    try {
      await this.externalEventBus.publishXpEarned(xpEvent);
      this.logger.debug({
        event: 'tournament_xp_dispatched',
        userId: won.userId,
        tournamentId: won.tournamentId,
        rank: won.rank,
        xp,
        idempotencyKey: xpEvent.idempotencyKey,
      });
    } catch (error) {
      this.logger.error({
        event: 'tournament_xp_dispatch_failed',
        userId: won.userId,
        tournamentId: won.tournamentId,
        rank: won.rank,
        idempotencyKey: xpEvent.idempotencyKey,
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
  }

  private deserializePayload(row: BaseOutboxRow): TournamentDomainEvent {
    const p = row.payload;
    if (!p || typeof p !== 'object') {
      throw new OutboxPayloadValidationError(row.eventType, 'payload must be an object');
    }

    switch (row.eventType) {
      case 'tournament.joined':
        return new TournamentJoinedEvent(
          requireStringField(p, 'tournamentId', row.eventType),
          requireStringField(p, 'userId', row.eventType),
          requireStringField(p, 'tournamentTitle', row.eventType),
          (p['categoryTitle'] as string | null) ?? null,
          new Date(requireStringField(p, 'timestamp', row.eventType)),
        );
      case 'tournament.participant.withdrawn':
        return new TournamentParticipantWithdrawnEvent(
          requireStringField(p, 'tournamentId', row.eventType),
          requireStringField(p, 'userId', row.eventType),
          new Date(requireStringField(p, 'timestamp', row.eventType)),
        );
      case 'tournament.starting_soon': {
        // Accept canonical `startsAt`, with backward-compatible fallback for in-flight `startedAt` rows
        const startsAtRaw = p['startsAt'] ?? p['startedAt'];
        if (typeof startsAtRaw !== 'string' || startsAtRaw.length === 0) {
          throw new OutboxPayloadValidationError(
            row.eventType,
            'missing or invalid string field "startsAt"',
          );
        }
        return new TournamentStartingSoonEvent(
          requireStringField(p, 'userId', row.eventType),
          requireStringField(p, 'tournamentId', row.eventType),
          requireStringField(p, 'tournamentTitle', row.eventType),
          (p['categoryTitle'] as string | null) ?? null,
          startsAtRaw,
          new Date(requireStringField(p, 'timestamp', row.eventType)),
        );
      }
      case 'tournament.completed':
        return new TournamentCompletedEvent(
          requireStringField(p, 'userId', row.eventType),
          requireStringField(p, 'tournamentId', row.eventType),
          requireStringField(p, 'tournamentTitle', row.eventType),
          (p['categoryTitle'] as string | null) ?? null,
          requireNumberField(p, 'rank', row.eventType),
          requireNumberField(p, 'totalParticipants', row.eventType),
          new Date(requireStringField(p, 'timestamp', row.eventType)),
        );
      case 'tournament.won':
        return new TournamentWonEvent(
          requireStringField(p, 'userId', row.eventType),
          requireStringField(p, 'tournamentId', row.eventType),
          requireStringField(p, 'tournamentTitle', row.eventType),
          (p['categoryTitle'] as string | null) ?? null,
          requireNumberField(p, 'rank', row.eventType),
          typeof p['prize'] === 'string' ? p['prize'] : undefined,
          new Date(requireStringField(p, 'timestamp', row.eventType)),
        );
      default:
        throw new OutboxPayloadValidationError(
          row.eventType,
          `unknown tournament event type: ${row.eventType}`,
        );
    }
  }

  private toSharedEvent(event: TournamentDomainEvent): SharedTournamentDomainEvent | null {
    switch (event.eventType) {
      case 'tournament.joined':
        return {
          eventType: 'tournament.joined',
          tournamentId: event.tournamentId,
          userId: event.userId,
          tournamentTitle: event.tournamentTitle,
          categoryTitle: event.categoryTitle,
          timestamp: event.occurredAt,
        };
      case 'tournament.participant.withdrawn':
        return {
          eventType: 'tournament.participant.withdrawn',
          tournamentId: event.tournamentId,
          userId: event.userId,
          timestamp: event.withdrawnAt,
        };
      case 'tournament.won':
        return {
          eventType: 'tournament.won',
          tournamentId: event.tournamentId,
          userId: event.userId,
          tournamentTitle: event.tournamentTitle,
          categoryTitle: event.categoryTitle,
          rank: event.rank,
          timestamp: event.timestamp,
        };
      default:
        return null;
    }
  }
}
