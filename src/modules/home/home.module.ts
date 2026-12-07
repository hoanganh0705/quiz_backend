import { Module } from '@nestjs/common';

import { RedisModule } from '@/core/redis/redis.module';

import { CategoryModule } from '@/modules/category/category.module';
import { QuizModule } from '@/modules/quiz/quiz.module';
import { RankingModule } from '@/modules/ranking/ranking.module';

import { HomeCacheService } from './application/home-cache.service';
import { HomeApplicationService } from './application/home.application.service';
import { HomeController } from './transport/controller/home.controller';
import { HomePresenter } from './transport/presenter/home.presenter';

@Module({
  imports: [QuizModule, CategoryModule, RankingModule, RedisModule],
  controllers: [HomeController],
  providers: [HomeApplicationService, HomeCacheService, HomePresenter],
  exports: [HomeApplicationService, HomeCacheService],
})
export class HomeModule {}
