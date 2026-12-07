import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { QuizModule } from '@/modules/quiz/quiz.module';

import { DailyChallengeApplicationService } from './application/daily-challenge.application.service';
import {
  DAILY_CHALLENGE_DOMAIN_EVENT_BUS,
  DailyChallengeDomainEventBus,
} from './domain/events/daily-challenge-domain.event-bus';
import { DAILY_CHALLENGE_OUTBOX_PORT, DAILY_CHALLENGE_REPOSITORY_PORT } from './domain/ports';
import { DailyChallengeXpOutboxProcessorService } from './infrastructure/outbox/daily-challenge-xp-outbox-processor.service';
import { DailyChallengeOutboxAdapter } from './infrastructure/outbox/daily-challenge-xp-outbox.adapter';
import { DailyChallengeXpOutboxSchedulerService } from './infrastructure/outbox/daily-challenge-xp-outbox.scheduler';
import { DailyChallengeRepository } from './infrastructure/repositories/daily-challenge.repository';
import { DailyChallengeSchedulerService } from './infrastructure/scheduler/daily-challenge-scheduler.service';
import { DailyChallengeController } from './transport/controller/daily-challenge.controller';
import { DailyChallengePresenter } from './transport/presenters/daily-challenge.presenter';

@Module({
  imports: [DatabaseModule, QuizModule],
  controllers: [DailyChallengeController],
  providers: [
    DailyChallengeApplicationService,
    DailyChallengeRepository,
    {
      provide: DAILY_CHALLENGE_REPOSITORY_PORT,
      useExisting: DailyChallengeRepository,
    },
    DailyChallengePresenter,
    DailyChallengeSchedulerService,
    DailyChallengeDomainEventBus,
    {
      provide: DAILY_CHALLENGE_DOMAIN_EVENT_BUS,
      useExisting: DailyChallengeDomainEventBus,
    },
    DailyChallengeOutboxAdapter,
    {
      provide: DAILY_CHALLENGE_OUTBOX_PORT,
      useExisting: DailyChallengeOutboxAdapter,
    },
    DailyChallengeXpOutboxProcessorService,
    DailyChallengeXpOutboxSchedulerService,
  ],
  exports: [DailyChallengeDomainEventBus, DAILY_CHALLENGE_DOMAIN_EVENT_BUS],
})
export class DailyChallengeModule {}
