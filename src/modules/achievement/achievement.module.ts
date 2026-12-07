import { forwardRef, Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';

import { AttemptModule } from '@/modules/attempt/attempt.module';
import { NotificationModule } from '@/modules/notification/notification.module';
import { RankingModule } from '@/modules/ranking/ranking.module';
import { TournamentModule } from '@/modules/tournament/tournament.module';
import { UserModule } from '@/modules/user/user.module';

import { AchievementHistoryService } from './application/achievement-history.service';
import { AchievementApplicationService } from './application/achievement.application.service';
import {
  ACHIEVEMENT_DOMAIN_EVENT_BUS,
  AchievementDomainEventBus,
} from './domain/events/achievement-domain.event-bus';
import { ACHIEVEMENT_CACHE_PORT, ACHIEVEMENT_REPOSITORY_PORT } from './domain/ports';
import { BadgeRevocationService } from './domain/services/badge-revocation.service';
import { RankAchievementService } from './domain/services/rank-achievement.service';
import { RuleEngineService } from './domain/services/rule-engine.service';
import { AchievementNotificationListener } from './infrastructure/adapters/achievement-notification-listener.adapter';
import { AchievementAttemptEventListenerAdapter } from './infrastructure/adapters/attempt-listener.adapter';
import { RankingEventAchievementListenerAdapter } from './infrastructure/adapters/ranking-event-listener.adapter';
import { AchievementTournamentEventListenerAdapter } from './infrastructure/adapters/tournament-listener.adapter';
import { UserAchievementListenerAdapter } from './infrastructure/adapters/user-achievement-listener.adapter';
import { UserActivityListenerAdapter } from './infrastructure/adapters/user-activity-listener.adapter';
import { AchievementCacheService } from './infrastructure/cache/achievement-cache.service';
import { AchievementOutboxProcessorService } from './infrastructure/outbox/achievement-outbox-processor.service';
import { AchievementRepository } from './infrastructure/repositories/achievement.repository.impl';
import {
  AchievementDefinitionRepository,
  AchievementLeaderboardRepository,
  UserAchievementRepository,
} from './infrastructure/repositories/aggregates';
import { ScheduledEvaluationService } from './infrastructure/scheduled/scheduled-evaluation.service';
import { AchievementAdminController } from './transport/controller/achievement-admin.controller';
import { AchievementController } from './transport/controller/achievement.controller';
import { AchievementPresenter } from './transport/presenters/achievement.presenter';

@Module({
  imports: [
    DatabaseModule,
    forwardRef(() => UserModule),
    forwardRef(() => RankingModule),
    forwardRef(() => NotificationModule),
    forwardRef(() => AttemptModule),
    forwardRef(() => TournamentModule),
  ],
  controllers: [AchievementController, AchievementAdminController],
  providers: [
    AchievementDomainEventBus,
    {
      provide: ACHIEVEMENT_DOMAIN_EVENT_BUS,
      useExisting: AchievementDomainEventBus,
    },

    RankAchievementService,
    RuleEngineService,
    BadgeRevocationService,

    AchievementRepository,
    {
      provide: ACHIEVEMENT_REPOSITORY_PORT,
      useExisting: AchievementRepository,
    },
    AchievementDefinitionRepository,
    UserAchievementRepository,
    AchievementLeaderboardRepository,

    AchievementCacheService,
    {
      provide: ACHIEVEMENT_CACHE_PORT,
      useExisting: AchievementCacheService,
    },

    ScheduledEvaluationService,

    AchievementAttemptEventListenerAdapter,
    AchievementTournamentEventListenerAdapter,
    UserActivityListenerAdapter,
    UserAchievementListenerAdapter,
    AchievementNotificationListener,
    RankingEventAchievementListenerAdapter,

    AchievementApplicationService,
    AchievementHistoryService,
    AchievementOutboxProcessorService,
    AchievementPresenter,
  ],
  exports: [AchievementDomainEventBus, ACHIEVEMENT_DOMAIN_EVENT_BUS],
})
export class AchievementModule {}
