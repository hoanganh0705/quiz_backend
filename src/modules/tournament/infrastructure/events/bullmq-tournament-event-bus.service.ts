import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type { TournamentDomainEventBusPort } from '../../domain/ports';
import { TOURNAMENT_QUEUE_TOKENS } from '../../domain/ports';
import type { TournamentDomainEvent } from '../../domain/events';
import { TournamentJoinedEvent, TournamentParticipantWithdrawnEvent } from '../../domain/events';
import {
  TournamentStartingSoonEvent,
  TournamentCompletedEvent,
  TournamentWonEvent,
} from '../../domain/events';
import { getCorrelationId } from '@/common/interceptors/correlation-id';
import { DEFAULT_BULLMQ_JOB_OPTIONS } from '@/core/queues/bullmq.config';

@Injectable()
export class BullmqTournamentEventBusService
  implements TournamentDomainEventBusPort, OnModuleDestroy
{
  constructor(
    @Inject(TOURNAMENT_QUEUE_TOKENS.QUEUE)
    private readonly eventQueue: Queue<TournamentEventJobData>,
    @InjectPinoLogger(BullmqTournamentEventBusService.name)
    private readonly logger: PinoLogger,
  ) {}

  async onModuleDestroy(): Promise<void> {
    if (typeof this.eventQueue?.close === 'function') {
      await this.eventQueue.close();
    }
  }

  subscribe(handler: (event: TournamentDomainEvent) => void | Promise<void>): () => void {
    this.subscribeInProcHandlers.push(handler);
    return () => {
      const index = this.subscribeInProcHandlers.indexOf(handler);
      if (index !== -1) {
        this.subscribeInProcHandlers.splice(index, 1);
      }
    };
  }

  private readonly subscribeInProcHandlers: Array<
    (event: TournamentDomainEvent) => void | Promise<void>
  > = [];

  async publish(event: TournamentDomainEvent): Promise<void> {
    const payload = serializeEvent(event);
    try {
      await this.eventQueue.add(event.eventType, payload, DEFAULT_BULLMQ_JOB_OPTIONS);
    } catch (error) {
      this.logger.warn({
        event: 'tournament_event_enqueue_failed_fallback_inproc',
        eventType: event.eventType,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      await this.dispatchToSubscribers(event);
    }
  }

  async dispatchToSubscribers(
    event: TournamentDomainEvent,
    options?: { rethrowOnFailure?: boolean },
  ): Promise<void> {
    let firstError: unknown;
    for (const handler of [...this.subscribeInProcHandlers]) {
      try {
        await handler(event);
      } catch (error) {
        this.logger.error({
          event: 'tournament_event_inproc_handler_error',
          eventType: event.eventType,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
        if (options?.rethrowOnFailure && firstError === undefined) {
          firstError = error;
        }
      }
    }
    if (firstError !== undefined) {
      throw firstError instanceof Error
        ? firstError
        : new Error(
            typeof firstError === 'string' ? firstError : 'Tournament event handler failed',
          );
    }
  }
}

// Discriminated-union serializer — converts class instances to plain JSON.
// Captures the current correlation ID (if any) from AsyncLocalStorage so the
// downstream BullMQ worker can restore it before invoking any handler.
function serializeEvent(event: TournamentDomainEvent): TournamentEventJobData {
  const correlationId = getCorrelationId();
  switch (event.eventType) {
    case 'tournament.joined':
      return {
        eventType: event.eventType,
        tournamentId: event.tournamentId,
        userId: event.userId,
        tournamentTitle: event.tournamentTitle,
        categoryTitle: event.categoryTitle,
        occurredAt: event.occurredAt.toISOString(),
        correlationId,
      };
    case 'tournament.participant.withdrawn':
      return {
        eventType: event.eventType,
        tournamentId: event.tournamentId,
        userId: event.userId,
        withdrawnAt: event.withdrawnAt.toISOString(),
        correlationId,
      };
    case 'tournament.starting_soon':
      return {
        eventType: event.eventType,
        userId: event.userId,
        tournamentId: event.tournamentId,
        tournamentTitle: event.tournamentTitle,
        categoryTitle: event.categoryTitle,
        startsAt: event.startsAt,
        timestamp: event.timestamp.toISOString(),
        correlationId,
      };
    case 'tournament.completed':
      return {
        eventType: event.eventType,
        userId: event.userId,
        tournamentId: event.tournamentId,
        tournamentTitle: event.tournamentTitle,
        categoryTitle: event.categoryTitle,
        rank: event.rank,
        totalParticipants: event.totalParticipants,
        timestamp: event.timestamp.toISOString(),
        correlationId,
      };
    case 'tournament.won':
      return {
        eventType: event.eventType,
        userId: event.userId,
        tournamentId: event.tournamentId,
        tournamentTitle: event.tournamentTitle,
        categoryTitle: event.categoryTitle,
        rank: event.rank,
        prize: event.prize,
        timestamp: event.timestamp.toISOString(),
        correlationId,
      };
  }
}

// Discriminated-union deserializer — reconstructs class instances from queue payload
export function deserializeEvent(data: TournamentEventJobData): TournamentDomainEvent {
  switch (data.eventType) {
    case 'tournament.joined':
      return new TournamentJoinedEvent(
        data.tournamentId,
        data.userId,
        (data as { tournamentTitle: string }).tournamentTitle,
        (data as { categoryTitle?: string | null }).categoryTitle ?? null,
        new Date(data.occurredAt),
      );
    case 'tournament.participant.withdrawn':
      return new TournamentParticipantWithdrawnEvent(
        data.tournamentId,
        data.userId,
        new Date(data.withdrawnAt),
      );
    case 'tournament.starting_soon':
      return new TournamentStartingSoonEvent(
        data.userId,
        data.tournamentId,
        data.tournamentTitle,
        data.categoryTitle ?? null,
        data.startsAt,
        new Date(data.timestamp),
      );
    case 'tournament.completed':
      return new TournamentCompletedEvent(
        data.userId,
        data.tournamentId,
        data.tournamentTitle,
        data.categoryTitle ?? null,
        data.rank,
        data.totalParticipants,
        new Date(data.timestamp),
      );
    case 'tournament.won':
      return new TournamentWonEvent(
        data.userId,
        data.tournamentId,
        data.tournamentTitle,
        data.categoryTitle ?? null,
        data.rank,
        data.prize,
        new Date(data.timestamp),
      );
  }
}

// Union type covering all event shapes as plain JSON (what BullMQ serializes)
export type TournamentEventJobData =
  | {
      eventType: 'tournament.joined';
      tournamentId: string;
      userId: string;
      tournamentTitle: string;
      categoryTitle?: string | null;
      occurredAt: string;
      correlationId?: string;
    }
  | {
      eventType: 'tournament.participant.withdrawn';
      tournamentId: string;
      userId: string;
      withdrawnAt: string;
      correlationId?: string;
    }
  | {
      eventType: 'tournament.starting_soon';
      userId: string;
      tournamentId: string;
      tournamentTitle: string;
      categoryTitle?: string | null;
      startsAt: string;
      timestamp: string;
      correlationId?: string;
    }
  | {
      eventType: 'tournament.completed';
      userId: string;
      tournamentId: string;
      tournamentTitle: string;
      categoryTitle?: string | null;
      rank: number;
      totalParticipants: number;
      timestamp: string;
      correlationId?: string;
    }
  | {
      eventType: 'tournament.won';
      userId: string;
      tournamentId: string;
      tournamentTitle: string;
      categoryTitle?: string | null;
      rank: number;
      prize?: string;
      timestamp: string;
      correlationId?: string;
    };
