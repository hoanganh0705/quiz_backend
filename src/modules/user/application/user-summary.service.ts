import { Inject, Injectable } from '@nestjs/common';

import { QUIZ_LISTING_PORT, type QuizListingPort } from '@/modules/quiz/domain/analytics';
import { SocialService } from '@/modules/social/domain/services/social.service';
import {
  COIN_REPOSITORY_PORT,
  type CoinRepositoryPort,
} from '@/modules/coins/domain/ports/coin-repository.port';
import { UserDomainService } from '../domain/user.service';
import { projectLevel, resolveLevelTitleLabel } from '../domain/types/level.types';
import { UserResponseMapper } from '../mappers/user-response.mapper';
import { UserSummaryResponseDto } from '../dto/response/user-summary.dto';
import { UserAnalyticsResponseDto } from '../dto/response/user-analytics.dto';
import { UserActivityItemDto } from '../dto/response/user-activity.dto';
import { UserApplicationService } from './user.application.service';

@Injectable()
export class UserSummaryService {
  constructor(
    private readonly userApplicationService: UserApplicationService,
    private readonly userDomainService: UserDomainService,
    private readonly mapper: UserResponseMapper,
    @Inject(QUIZ_LISTING_PORT)
    private readonly quizListing: QuizListingPort,
    private readonly socialService: SocialService,
    @Inject(COIN_REPOSITORY_PORT)
    private readonly coinRepository: CoinRepositoryPort,
  ) {}

  async getSummary(
    targetUserId: string,
    _requesterId: string,
    acceptLanguage?: string,
  ): Promise<UserSummaryResponseDto> {
    const [me, quizAnalytics, userAnalytics, socialCounts, wallet] = await Promise.all([
      this.userDomainService.getMe(targetUserId),
      this.quizListing.getMyQuizAnalytics(targetUserId),
      this.userDomainService.getUserAnalytics(targetUserId, targetUserId),
      this.socialService.getSocialCounts(targetUserId),
      this.coinRepository.getWallet(targetUserId),
    ]);

    const level = projectLevel(me.xpTotal);

    return {
      userId: me.userId,
      username: me.username,
      displayName: me.displayName,
      avatarUrl: this.mapper.resolveAvatarUrl(me.avatarPublicId, me.avatarUrl),
      bio: me.bio,
      country: null,
      countryCode: null,
      bgImageUrl: null,
      createdAt: me.createdAt,
      updatedAt: me.updatedAt,
      xpTotal: me.xpTotal,
      level: level.level,
      currentLevelXP: level.currentLevelXP,
      nextLevelXP: level.nextLevelXP,
      xpProgressPercent: level.xpProgressPercent,
      levelTitle: level.levelTitle,
      levelTitleLocalised: resolveLevelTitleLabel(level.levelTitle, acceptLanguage),
      currentStreak: me.currentStreak,
      longestStreak: me.longestStreak,
      quizzesCreated: quizAnalytics.totalQuizzes,
      quizzesPublished: quizAnalytics.publishedQuizzes,
      quizzesTaken: userAnalytics.summary.completedQuizzes,
      followers: socialCounts.followerCount,
      following: socialCounts.followingCount,
      friends: socialCounts.friendCount,
      coinBalance: wallet?.balance ?? 0,
    };
  }

  async getAnalytics(targetUserId: string, requesterId: string): Promise<UserAnalyticsResponseDto> {
    return this.userApplicationService.getUserAnalytics(targetUserId, requesterId);
  }

  async getRecentActivity(
    targetUserId: string,
    _requesterId: string,
    limit: number,
  ): Promise<UserActivityItemDto[]> {
    const result = await this.userApplicationService.listMyActivity(targetUserId, { limit });
    return result.items ?? [];
  }
}
