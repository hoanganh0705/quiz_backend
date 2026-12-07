import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { UserDomainService } from '../domain/user.service';
import { UserResponseMapper } from '../mappers/user-response.mapper';
import { UserAnalyticsResponseMapper } from '../mappers/user-analytics-response.mapper';
import { UserActivityCursorMapper } from '../mappers/user-activity-cursor.mapper';
import { UpdateMeDto } from '../dto/request/update-me.dto';
import { UpdateMeSettingsDto } from '../dto/request/update-me-settings.dto';
import type { UserActivityResponseDto } from '../dto/response/user-activity.dto';
import type { UserLookupResponseDto } from '../dto/response/user-lookup.dto';
import type { UserMeResponseDto } from '../dto/response/user-me.dto';
import type { UserRankingResponseDto } from '../dto/response/user-ranking.dto';
import type { UserAnalyticsResponseDto } from '../dto/response/user-analytics.dto';
import type { ListUserActivityQueryDto } from '../dto/request/list-user-activity-query.dto';
import type { UpdateProfileCommand, UpdateSettingsCommand } from '../domain/types/user-commands';
import type { UserActivityRow } from '../domain/ports/user-repository.port';
import { isObjectRecord } from '@/common/utils/object.util';
import { StorageApplicationService } from '@/core/storage/application/storage.application.service';
import { StorageImageLifecycleService } from '@/core/storage/application/storage-image-lifecycle.service';
import {
  USER_REPOSITORY_PORT,
  type UserRepositoryPort,
} from '../domain/ports/user-repository.port';

@Injectable()
export class UserApplicationService {
  constructor(
    private readonly userDomainService: UserDomainService,
    private readonly mapper: UserResponseMapper,
    private readonly storageOwnership: StorageApplicationService,
    private readonly storageLifecycle: StorageImageLifecycleService,
    @Inject(USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @InjectPinoLogger(UserApplicationService.name)
    private readonly logger: PinoLogger,
  ) {}

  async getMe(userId: string): Promise<UserMeResponseDto> {
    const row = await this.userDomainService.getMe(userId);
    return this.mapper.toUserMeResponse(row);
  }

  async getUserByUsername(username: string): Promise<UserLookupResponseDto> {
    const row = await this.userDomainService.getUserByUsername(username);
    return this.mapper.toUserLookupResponse(row);
  }

  async getUserRanking(
    userId: string,
    requesterId: string | null,
  ): Promise<UserRankingResponseDto> {
    const summary = await this.userDomainService.getUserRanking(userId, requesterId);
    return summary;
  }

  async getUserAnalytics(
    userId: string,
    requesterId: string | null,
  ): Promise<UserAnalyticsResponseDto> {
    const analytics = await this.userDomainService.getUserAnalytics(userId, requesterId);
    return UserAnalyticsResponseMapper.toResponse(analytics);
  }

  async updateProfile(userId: string, dto: UpdateMeDto): Promise<UserMeResponseDto> {
    if (dto.avatarPublicId !== undefined && dto.avatarPublicId !== null) {
      const owns = await this.storageOwnership.userOwnsAssetForPurpose({
        publicId: dto.avatarPublicId,
        ownerId: userId,
        purpose: 'avatar',
      });
      if (!owns) {
        throw new ForbiddenException({
          code: 'ASSET_NOT_OWNED',
          message:
            'The supplied avatar publicId is not owned by the authenticated user for the avatar purpose.',
        });
      }
    }

    // Snapshot the previous avatar publicId BEFORE persisting the update so
    // the lifecycle service can delete the replaced object from storage.
    const previousAvatarPublicId = await this.userRepository.findAvatarPublicIdByUserId(userId);

    const command: UpdateProfileCommand = {};
    if (dto.displayName !== undefined) {
      command.displayName = dto.displayName;
    }
    if (dto.bio !== undefined) {
      command.bio = dto.bio;
    }
    if (dto.avatarPublicId !== undefined) {
      command.avatarPublicId = dto.avatarPublicId;
    }
    if (dto.avatarUrl !== undefined) {
      command.avatarUrl = dto.avatarUrl;
    }

    const row = await this.userDomainService.updateProfile(userId, command);
    if (!row) {
      throw new BadRequestException({
        code: 'USER_NOT_FOUND',
        message: 'The authenticated user could not be located.',
      });
    }

    if (dto.avatarPublicId !== undefined) {
      // Fail open: the profile update has already succeeded. The avatar
      // (if any) is auxiliary metadata and the lifecycle service is best
      // effort — surface failures as a warn log rather than failing the
      // whole PATCH. See issue `user_profile_update_lifecycle_fail_open`.
      try {
        await this.storageLifecycle.replaceAvatar(userId, dto.avatarPublicId, () =>
          Promise.resolve(previousAvatarPublicId),
        );
      } catch (err) {
        this.logger.warn({
          event: 'storage_lifecycle_unexpected_error',
          userId,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return this.mapper.toUserMeResponse(row);
  }

  async updateSettings(userId: string, dto: UpdateMeSettingsDto): Promise<UserMeResponseDto> {
    const preferences = dto.preferences ?? undefined;
    const privacy = dto.privacy ?? undefined;
    if (preferences === undefined && privacy === undefined) {
      throw new BadRequestException(
        'UpdateMeSettings requires at least one of `preferences` or `privacy`',
      );
    }
    const command: UpdateSettingsCommand = {
      ...(preferences !== undefined ? { preferences } : {}),
      ...(privacy !== undefined ? { privacy } : {}),
    };
    const row = await this.userDomainService.updateSettings(userId, command);
    return this.mapper.toUserMeResponse(row);
  }

  async listMyActivity(
    userId: string,
    query: ListUserActivityQueryDto,
  ): Promise<UserActivityResponseDto> {
    const cursor = query.cursor ? UserActivityCursorMapper.parse(query.cursor) : null;

    const { items, limit, hasNextPage, nextCursor } = await this.userDomainService.listUserActivity(
      userId,
      { limit: query.limit, cursor },
    );

    return {
      items: items.map((item) => toUserActivityItem(this.logger, item)),
      pagination: toPagination(limit, hasNextPage, nextCursor, UserActivityCursorMapper.serialize),
    };
  }
}

const toPagination = <Cursor>(
  limit: number,
  hasNextPage: boolean,
  nextCursor: Cursor | null,
  serialize: (cursor: Cursor) => string,
): {
  limit: number;
  hasNextPage: boolean;
  nextCursor: string | null;
} => ({
  limit,
  hasNextPage,
  nextCursor: nextCursor ? serialize(nextCursor) : null,
});

const toUserActivityItem = (
  logger: PinoLogger,
  item: UserActivityRow,
): UserActivityResponseDto['items'][number] => {
  if (!isObjectRecord(item.metadata)) {
    logger.warn({
      event: 'user_activity_metadata_invalid_shape',
      activityEventId: item.eventId,
      eventType: item.eventType,
      metadataType:
        item.metadata === null
          ? 'null'
          : Array.isArray(item.metadata)
            ? 'array'
            : typeof item.metadata,
    });
    return {
      eventId: item.eventId,
      eventType: item.eventType,
      createdAt: item.createdAt,
      metadata: null,
    };
  }

  return {
    eventId: item.eventId,
    eventType: item.eventType,
    createdAt: item.createdAt,
    metadata: item.metadata,
  };
};
