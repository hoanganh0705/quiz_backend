import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { QuizModule } from '@/modules/quiz/quiz.module';

import { TagApplicationService } from './application/tag.application.service';
import { TagDomainEventBus } from './domain/events/tag-domain.event-bus';
import {
  TAG_DOMAIN_EVENT_BUS,
  TAG_FOLLOW_REPOSITORY_PORT,
  TAG_RANKING_REPOSITORY_PORT,
  TAG_REPOSITORY_PORT,
} from './domain/ports';
import { TagDomainService } from './domain/tag.service';
import { TagRankingCache } from './infrastructure/cache/tag-ranking-cache.service';
import { TagFollowRepository } from './infrastructure/repositories/tag-follow.repository';
import { TagRankingRepository } from './infrastructure/repositories/tag-ranking.repository';
import { TagRepository } from './infrastructure/repositories/tag.repository';
import { TagEventBootstrapService } from './tag-event-bootstrap.service';
import { TagController } from './transport/controllers/tag.controller';
import { UserTagController } from './transport/controllers/user-tag.controller';
import { TagPresenter } from './transport/presenters/tag.presenter';

@Module({
  imports: [DatabaseModule, RedisModule, QuizModule],
  controllers: [TagController, UserTagController],
  providers: [
    TagApplicationService,
    TagDomainService,
    TagRepository,
    TagFollowRepository,
    TagRankingRepository,
    TagDomainEventBus,
    TagRankingCache,
    TagEventBootstrapService,
    TagPresenter,
    { provide: TAG_REPOSITORY_PORT, useExisting: TagRepository },
    { provide: TAG_FOLLOW_REPOSITORY_PORT, useExisting: TagFollowRepository },
    { provide: TAG_RANKING_REPOSITORY_PORT, useExisting: TagRankingRepository },
    { provide: TAG_DOMAIN_EVENT_BUS, useExisting: TagDomainEventBus },
  ],
  exports: [],
})
export class TagModule {}
