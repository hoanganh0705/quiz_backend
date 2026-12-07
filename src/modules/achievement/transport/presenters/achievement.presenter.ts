import { Injectable } from '@nestjs/common';

import { ApiResponse } from '@/common/responses/api-response';

import type { ApiResponseEnvelope } from '@/common/responses/api-response';
import type { OffsetPagination } from '@/common/responses/pagination';
import type {
  AdminAchievementHistoryItemDto,
  ReevaluateUserResponseDto,
} from '../../dto/response/achievement-admin-response.dto';
import type { AchievementHistoryItemResponseDto } from '../../dto/response/achievement-history-item-response.dto';
import type { BadgeCatalogItemResponseDto } from '../../dto/response/badge-catalog-item-response.dto';
import type { BadgeDetailsResponseDto } from '../../dto/response/badge-details-response.dto';
import type { MyBadgeItemDto } from '../../dto/response/my-badges-response.dto';
import type { PublicAchievementProfileResponseDto } from '../../dto/response/public-achievement-profile-response.dto';

export interface PaginatedAchievementItems<T> {
  items: T[];
  total: number;
  limit?: number;
  offset?: number;
}

@Injectable()
export class AchievementPresenter {
  private static readonly ok = <T>(payload: T): ApiResponseEnvelope<T> => ApiResponse.ok(payload);

  private static offsetPaginate<T>(
    payload: PaginatedAchievementItems<T>,
    defaultLimit: number,
  ): ApiResponseEnvelope<T[]> {
    const limit = payload.limit ?? defaultLimit;
    const offset = payload.offset ?? 0;
    const page = Math.floor(offset / limit) + 1;
    const pagination: OffsetPagination = {
      kind: 'offset',
      page,
      limit,
      total: payload.total,
      hasMore: offset + payload.items.length < payload.total,
    };
    return ApiResponse.page(payload.items, pagination);
  }

  readonly getBadgeDetails = AchievementPresenter.ok<BadgeDetailsResponseDto>;
  readonly getPublicAchievementProfile =
    AchievementPresenter.ok<PublicAchievementProfileResponseDto>;
  readonly reevaluateUser = AchievementPresenter.ok<ReevaluateUserResponseDto>;

  readonly getBadgeCatalog = (payload: PaginatedAchievementItems<BadgeCatalogItemResponseDto>) =>
    AchievementPresenter.offsetPaginate(payload, 20);

  readonly getMyBadges = (payload: PaginatedAchievementItems<MyBadgeItemDto>) =>
    AchievementPresenter.offsetPaginate(payload, 20);

  readonly getMyAchievementHistory = (
    payload: PaginatedAchievementItems<AchievementHistoryItemResponseDto>,
  ) => AchievementPresenter.offsetPaginate(payload, 20);

  readonly getUserHistory = (payload: PaginatedAchievementItems<AdminAchievementHistoryItemDto>) =>
    AchievementPresenter.offsetPaginate(payload, 50);
}
