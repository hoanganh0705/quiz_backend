import { Inject, Injectable } from '@nestjs/common';

import { CategoryQueryService } from '@/modules/category/application/category-query.service';
import { QUIZ_LISTING_PORT } from '@/modules/quiz/application/ports/quiz-listing.port';
import { RecentWinnersService } from '@/modules/ranking/application/recent-winners.service';
import { LeaderboardService } from '@/modules/ranking/domain/services/leaderboard.service';
import { RankingPeriodEnum } from '@/modules/ranking/dto/request/leaderboard-query.dto';

import { HomeBundleResponseDto } from '../dto/response/home-bundle-response.dto';

import { HomeCacheService } from './home-cache.service';

import type { CategoryResponseDto } from '@/modules/category/dto/response/category-response.dto';
import type { QuizListingPort } from '@/modules/quiz/application/ports/quiz-listing.port';

function unwrapCategories(value: unknown): CategoryResponseDto[] {
  if (value && typeof value === 'object' && 'items' in value) {
    const items = (value as { items?: unknown }).items;
    if (Array.isArray(items)) {
      return items as CategoryResponseDto[];
    }
  }
  return [];
}

@Injectable()
export class HomeApplicationService {
  constructor(
    @Inject(QUIZ_LISTING_PORT)
    private readonly quizApplicationService: QuizListingPort,
    private readonly categoryQueryService: CategoryQueryService,
    private readonly recentWinnersService: RecentWinnersService,
    private readonly leaderboardService: LeaderboardService,
    private readonly homeCache: HomeCacheService,
  ) {}

  async getBundle(): Promise<HomeBundleResponseDto> {
    return this.homeCache.getOrSetBundle(async () => this.fetchBundle());
  }

  private async fetchBundle(): Promise<HomeBundleResponseDto> {
    const [
      featuredResult,
      trendingResult,
      popularResult,
      categoriesResult,
      recentWinners,
      topPlayersResult,
    ] = await Promise.all([
      this.quizApplicationService.getFeaturedQuizzes({ limit: 12 }),
      this.quizApplicationService.getTrendingQuizzes(10),
      this.quizApplicationService.getPopularQuizzes(10),
      this.categoryQueryService.listCategories({
        limit: 20,
      }),
      this.recentWinnersService.getRecentWinners(10),
      this.leaderboardService.getGlobalLeaderboard({
        period: RankingPeriodEnum.WEEKLY,
        limit: 5,
        offset: 0,
      }),
    ]);

    return {
      featured: featuredResult.items ?? [],
      trending: trendingResult,
      popular: popularResult,
      categories: unwrapCategories(categoriesResult),
      recentWinners,
      topPlayers: topPlayersResult.entries,
    };
  }
}
