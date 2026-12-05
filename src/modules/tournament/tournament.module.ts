import { Module } from '@nestjs/common';
import { ConnectionOptions, Queue } from 'bullmq';
import { DatabaseModule } from '@/core/database/database.module';
import { NotificationModule } from '@/modules/notification/notification.module';
import { AttemptModule } from '@/modules/attempt/attempt.module';
import { CategoryModule } from '@/modules/category/category.module';
import { SHARED_TOURNAMENT_EVENT_BUS } from '@/common/events/tournament-shared-events';
import { TournamentApplicationService } from './application/tournament.application.service';
import { TournamentService } from './domain/tournament.service';
import { TournamentLifecycleService } from './domain/tournament-lifecycle.service';
import { TournamentResponseMapper } from './mappers/tournament-response.mapper';
import { TournamentController } from './transport/controller/tournament.controller';
import { TournamentPresenter } from './transport/presenters/tournament.presenter';
import { TOURNAMENT_REPOSITORY_PORT, TOURNAMENT_OUTBOX_PORT } from './domain/ports';
import { TournamentRepository } from './infrastructure/repositories/tournament.repository';
import { TournamentCrudRepository } from './infrastructure/repositories/aggregates/tournament-crud.repository';
import { TournamentParticipantRepository } from './infrastructure/repositories/aggregates/tournament-participant.repository';
import { TournamentRoundRepository } from './infrastructure/repositories/aggregates/tournament-round.repository';
import { TournamentRoundParticipantRepository } from './infrastructure/repositories/aggregates/tournament-round-participant.repository';
import { TournamentStatsRepository } from './infrastructure/repositories/aggregates/tournament-stats.repository';
import {
  TOURNAMENT_DOMAIN_EVENT_BUS,
  TOURNAMENT_QUEUE_NAME,
  TOURNAMENT_QUEUE_TOKENS,
} from './domain/ports';
import { BullmqTournamentEventBusService } from './infrastructure/events/bullmq-tournament-event-bus.service';
import { TournamentEventProcessor } from './infrastructure/events/tournament-event.processor';
import { TournamentSchedulerService } from './infrastructure/scheduler/tournament-scheduler.service';
import { TournamentListenerAdapter } from './infrastructure/adapters/tournament-listener.adapter';
import { TournamentAttemptEventListenerAdapter } from './infrastructure/adapters/tournament-attempt-event-listener.adapter';
import { SharedTournamentEventBusAdapter } from './domain/events/shared-tournament-event-bus.adapter';
import { TournamentOutboxAdapter } from './infrastructure/outbox/tournament-outbox.adapter';
import { TournamentOutboxProcessorService } from './infrastructure/outbox/tournament-outbox-processor.service';
import { TournamentOutboxSchedulerService } from './infrastructure/outbox/tournament-outbox-scheduler.service';
import { redisConfig } from '@/core/config';
import type { RedisConfig } from '@/core/config';
import { createBullMqConnectionOptions, createBullMqPrefix } from '@/core/queues/bullmq.config';

@Module({
  imports: [DatabaseModule, NotificationModule, AttemptModule, CategoryModule],
  providers: [
    TournamentApplicationService,
    TournamentService,
    TournamentLifecycleService,
    // Aggregate repositories (injected by the façade)
    TournamentCrudRepository,
    TournamentParticipantRepository,
    TournamentRoundRepository,
    TournamentRoundParticipantRepository,
    TournamentStatsRepository,
    // Façade — bound to the port so consumers are unchanged
    TournamentRepository,
    BullmqTournamentEventBusService,
    TournamentEventProcessor,
    TournamentSchedulerService,
    TournamentResponseMapper,
    TournamentPresenter,
    { provide: TOURNAMENT_REPOSITORY_PORT, useExisting: TournamentRepository },
    { provide: TOURNAMENT_DOMAIN_EVENT_BUS, useExisting: BullmqTournamentEventBusService },
    TournamentOutboxAdapter,
    { provide: TOURNAMENT_OUTBOX_PORT, useExisting: TournamentOutboxAdapter },
    TournamentOutboxProcessorService,
    TournamentOutboxSchedulerService,
    {
      provide: TOURNAMENT_QUEUE_TOKENS.CONNECTION,
      inject: [redisConfig.KEY],
      useFactory: (redis: RedisConfig): ConnectionOptions => createBullMqConnectionOptions(redis),
    },
    {
      provide: TOURNAMENT_QUEUE_TOKENS.QUEUE,
      inject: [TOURNAMENT_QUEUE_TOKENS.CONNECTION, redisConfig.KEY],
      useFactory: (connection: ConnectionOptions, redis: RedisConfig) => {
        return new Queue(TOURNAMENT_QUEUE_NAME, {
          connection,
          prefix: createBullMqPrefix(redis),
        });
      },
    },
    TournamentListenerAdapter,
    TournamentAttemptEventListenerAdapter,
    SharedTournamentEventBusAdapter,
    {
      provide: SHARED_TOURNAMENT_EVENT_BUS,
      useExisting: SharedTournamentEventBusAdapter,
    },
  ],
  controllers: [TournamentController],
  exports: [
    TournamentApplicationService,
    TournamentLifecycleService,
    TOURNAMENT_DOMAIN_EVENT_BUS,
    BullmqTournamentEventBusService,
    TOURNAMENT_QUEUE_TOKENS.QUEUE,
    SHARED_TOURNAMENT_EVENT_BUS,
  ],
})
export class TournamentModule {}
