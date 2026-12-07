import { forwardRef as nestForwardRef, Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { AchievementModule } from '@/modules/achievement/achievement.module';
import { AttemptModule } from '@/modules/attempt/attempt.module';
import { DailyChallengeModule } from '@/modules/daily-challenge/daily-challenge.module';
import { UserModule } from '@/modules/user/user.module';

import { CoinApplicationService } from './application/coin.application.service';
import { COIN_DOMAIN_EVENT_BUS } from './domain/events/coin-domain-event-bus.port';
import { CoinDomainEventBus } from './domain/events/coin-domain.event-bus';
import { COIN_INGESTION_PORT } from './domain/ports/coin-ingestion.port';
import { COIN_OUTBOX_PORT } from './domain/ports/coin-outbox.port';
import { COIN_REPOSITORY_PORT } from './domain/ports/coin-repository.port';
import { COIN_SPEND_PORT } from './domain/ports/coin-spend.port';
import { CoinIngestionService } from './domain/services/coin-ingestion.service';
import { CoinMetricsService } from './domain/services/coin-metrics.service';
import { CoinSpendService } from './domain/services/coin-spend.service';
import { AchievementCoinListenerAdapter } from './infrastructure/adapters/achievement-coin-listener.adapter';
import { AttemptCoinListenerAdapter } from './infrastructure/adapters/attempt-coin-listener.adapter';
import { CoinWebSocketListener } from './infrastructure/adapters/coin-websocket-listener.adapter';
import { DailyChallengeCoinListenerAdapter } from './infrastructure/adapters/daily-challenge-coin-listener.adapter';
import { StreakCoinListenerAdapter } from './infrastructure/adapters/streak-coin-listener.adapter';
import { TournamentCoinListenerAdapter } from './infrastructure/adapters/tournament-coin-listener.adapter';
import { CoinOutboxProcessorService } from './infrastructure/outbox/coin-outbox-processor.service';
import { CoinOutboxAdapter } from './infrastructure/outbox/coin-outbox.adapter';
import { CoinRepository } from './infrastructure/repositories/coin.repository';
import { CoinReconciliationSchedulerService } from './infrastructure/scheduler/coin-reconciliation.scheduler';
import { CoinController } from './transport/controller/coin.controller';
import { CoinGateway } from './transport/gateway/coin.gateway';
import { CoinPresenter } from './transport/presenters/coin.presenter';

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    AttemptModule,
    AchievementModule,
    DailyChallengeModule,
    nestForwardRef(() => UserModule),
  ],
  controllers: [CoinController],
  providers: [
    CoinIngestionService,
    {
      provide: COIN_INGESTION_PORT,
      useExisting: CoinIngestionService,
    },
    CoinSpendService,
    {
      provide: COIN_SPEND_PORT,
      useExisting: CoinSpendService,
    },
    CoinMetricsService,

    CoinDomainEventBus,
    {
      provide: COIN_DOMAIN_EVENT_BUS,
      useExisting: CoinDomainEventBus,
    },

    CoinRepository,
    {
      provide: COIN_REPOSITORY_PORT,
      useExisting: CoinRepository,
    },
    CoinOutboxAdapter,
    {
      provide: COIN_OUTBOX_PORT,
      useExisting: CoinOutboxAdapter,
    },
    CoinOutboxProcessorService,
    CoinReconciliationSchedulerService,

    AttemptCoinListenerAdapter,
    DailyChallengeCoinListenerAdapter,
    StreakCoinListenerAdapter,
    AchievementCoinListenerAdapter,
    TournamentCoinListenerAdapter,

    CoinGateway,
    CoinWebSocketListener,

    CoinPresenter,
    CoinApplicationService,
  ],
  exports: [COIN_REPOSITORY_PORT, COIN_DOMAIN_EVENT_BUS, CoinGateway],
})
export class CoinModule {}
