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

  async assertProfileVisible(targetUserId: string, requesterId: string | null): Promise<void> {
    await this.userDomainService.assertProfileVisible(targetUserId, requesterId);
  }

  async getPrivacyFlags(targetUserId: string) {
    return this.userDomainService.getUserPrivacyFlags(targetUserId);
  }

  async getSummary(
    targetUserId: string,
    requesterId: string | null,
    acceptLanguage?: string,
    options?: {
      showStatistics?: boolean;
      preloadedAnalytics?: UserAnalyticsResponseDto | null;
      preloadedWallet?: { balance: number } | null;
    },
  ): Promise<UserSummaryResponseDto> {
    const isOwner = requesterId !== null && requesterId === targetUserId;
    const includeStats = isOwner || (options?.showStatistics ?? true);

    const [me, quizAnalytics, userAnalytics, socialCounts, wallet] = await Promise.all([
      this.userDomainService.getMe(targetUserId),
      this.quizListing.getMyQuizAnalytics(targetUserId),
      options?.preloadedAnalytics !== undefined
        ? Promise.resolve(options.preloadedAnalytics)
        : includeStats
          ? this.userDomainService.getUserAnalytics(targetUserId, requesterId)
          : Promise.resolve(null),
      this.socialService.getSocialCounts(targetUserId),
      options?.preloadedWallet !== undefined
        ? Promise.resolve(options.preloadedWallet)
        : isOwner
          ? this.coinRepository.getWallet(targetUserId)
          : Promise.resolve(null),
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
      quizzesTaken: userAnalytics?.summary.completedQuizzes ?? 0,
      followers: socialCounts.followerCount,
      following: socialCounts.followingCount,
      friends: socialCounts.friendCount,
      coinBalance: isOwner ? (wallet?.balance ?? 0) : null,
    };
  }

  async getAnalytics(
    targetUserId: string,
    requesterId: string | null,
  ): Promise<UserAnalyticsResponseDto> {
    return this.userApplicationService.getUserAnalytics(targetUserId, requesterId);
  }

  async getRecentActivity(
    targetUserId: string,
    requesterId: string | null,
    limit: number,
  ): Promise<UserActivityItemDto[]> {
    await this.userDomainService.assertPrivacyFlag(targetUserId, requesterId, 'showActivity');
    const result = await this.userApplicationService.listMyActivity(targetUserId, { limit });
    return result.items ?? [];
  }
}
