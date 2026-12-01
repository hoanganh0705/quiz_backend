import { Module, forwardRef } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';
import { SocialApplicationService } from './application/social-application.service';
import { SocialService } from './domain/services/social.service';
import {
  SocialRepository,
  FriendshipRepository,
  BlockRepository,
} from './infrastructure/repositories';
import { SocialCacheService } from './infrastructure/cache';
import { RankingAdapter } from './infrastructure/adapters/ranking.adapter';
import { SocialNotificationListener } from './infrastructure/adapters/social-notification-listener.adapter';
import { SocialController } from './transport/controller/social.controller';
import { SocialPresenter } from './transport/presenters/social.presenter';
import {
  SOCIAL_REPOSITORY_PORT,
  FRIENDSHIP_REPOSITORY_PORT,
  BLOCK_REPOSITORY_PORT,
} from './domain/ports';
import { SocialDomainEventBus } from './domain/events';
import { RANKING_PORT } from './domain/ports/ranking.port';
import { SOCIAL_DOMAIN_EVENT_BUS } from './domain/events/social-event-bus.port';
import { UserModule } from '@/modules/user/user.module';
import { NotificationModule } from '@/modules/notification/notification.module';
import { RankingModule } from '@/modules/ranking/ranking.module';

@Module({
  imports: [
    DatabaseModule,
    RedisModule,
    forwardRef(() => UserModule),
    forwardRef(() => NotificationModule),
    forwardRef(() => RankingModule),
    JwtModule,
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
  exports: [
    SocialService,
    SocialApplicationService,
    SocialDomainEventBus,
    SOCIAL_DOMAIN_EVENT_BUS,
    FRIENDSHIP_REPOSITORY_PORT,
    BLOCK_REPOSITORY_PORT,
  ],
})
export class SocialModule {}
