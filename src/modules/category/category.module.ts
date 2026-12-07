import { Module } from '@nestjs/common';

import { DatabaseModule } from '@/core/database/database.module';
import { RedisModule } from '@/core/redis/redis.module';

import { QuizModule } from '@/modules/quiz/quiz.module';

import { CategoryQueryService } from './application/category-query.service';
import { CategoryApplicationService } from './application/category.application.service';
import { CategoryEventBootstrapService } from './category-event-bootstrap.service';
import { CategoryDomainService } from './domain/category.service';
import { CategoryDomainEventBus } from './domain/events/category-domain.event-bus';
import {
  CATEGORY_DOMAIN_EVENT_BUS,
  CATEGORY_FOLLOW_REPOSITORY_PORT,
  CATEGORY_RANKING_REPOSITORY_PORT,
  CATEGORY_REPOSITORY_PORT,
} from './domain/ports';
import { CategoryRankingCache } from './infrastructure/cache/category-ranking-cache.service';
import { CategoryFollowRepository } from './infrastructure/repositories/category-follow.repository';
import { CategoryRankingRepository } from './infrastructure/repositories/category-ranking.repository';
import { CategoryRepository } from './infrastructure/repositories/category.repository';
import { CategoryController } from './transport/controllers/category.controller';
import { UserCategoryController } from './transport/controllers/user-category.controller';
import { CategoryPresenter } from './transport/presenters/category.presenter';

@Module({
  imports: [DatabaseModule, RedisModule, QuizModule],
  controllers: [CategoryController, UserCategoryController],
  providers: [
    CategoryApplicationService,
    CategoryQueryService,
    CategoryPresenter,
    CategoryDomainService,
    CategoryRepository,
    CategoryFollowRepository,
    CategoryRankingRepository,
    CategoryDomainEventBus,
    CategoryRankingCache,
    CategoryEventBootstrapService,
    { provide: CATEGORY_REPOSITORY_PORT, useExisting: CategoryRepository },
    { provide: CATEGORY_FOLLOW_REPOSITORY_PORT, useExisting: CategoryFollowRepository },
    { provide: CATEGORY_RANKING_REPOSITORY_PORT, useExisting: CategoryRankingRepository },
    { provide: CATEGORY_DOMAIN_EVENT_BUS, useExisting: CategoryDomainEventBus },
  ],
  exports: [CategoryQueryService, CATEGORY_REPOSITORY_PORT],
})
export class CategoryModule {}
