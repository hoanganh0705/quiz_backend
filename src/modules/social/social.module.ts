import { forwardRef, Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { NotificationModule } from '@/modules/notification/notification.module';
import { RankingModule } from '@/modules/ranking/ranking.module';
import { UserModule } from '@/modules/user/user.module';

import { SocialApplicationService } from './application/social-application.service';
import { SocialDomainEventBus } from './domain/events';
import { SOCIAL_DOMAIN_EVENT_BUS } from './domain/events/social-event-bus.port';
import {
  BLOCK_REPOSITORY_PORT,
  FRIENDSHIP_REPOSITORY_PORT,
  SOCIAL_REPOSITORY_PORT,
} from './domain/ports';
import { RANKING_PORT } from './domain/ports/ranking.port';
import { SocialService } from './domain/services/social.service';
import { RankingAdapter } from './infrastructure/adapters/ranking.adapter';
import { SocialNotificationListener } from './infrastructure/adapters/social-notification-listener.adapter';
import { SocialCacheService } from './infrastructure/cache';
import {
  BlockRepository,
  FriendshipRepository,
  SocialRepository,
} from './infrastructure/repositories';
import { SocialController } from './transport/controller/social.controller';
import { SocialPresenter } from './transport/presenters/social.presenter';

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    forwardRef(() => UserModule),
    NotificationModule,
    RankingModule,
  ],
  providers: [
    SocialApplicationService,
    SocialService,
    SocialRepository,
    FriendshipRepository,
    BlockRepository,
    SocialCacheService,
    SocialPresenter,
    RankingAdapter,
    SocialNotificationListener,
    SocialDomainEventBus,
    { provide: SOCIAL_DOMAIN_EVENT_BUS, useExisting: SocialDomainEventBus },
    { provide: SOCIAL_REPOSITORY_PORT, useExisting: SocialRepository },
    { provide: FRIENDSHIP_REPOSITORY_PORT, useExisting: FriendshipRepository },
    { provide: BLOCK_REPOSITORY_PORT, useExisting: BlockRepository },
    { provide: RANKING_PORT, useExisting: RankingAdapter },
  ],
  controllers: [SocialController],
  exports: [SocialService, FRIENDSHIP_REPOSITORY_PORT, BLOCK_REPOSITORY_PORT],
})
export class SocialModule {}
