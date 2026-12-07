import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type {
  UserActivityRow,
  UserLookupRow,
  UserMeRow,
  UserRankingRow,
} from './ports/user-repository.port';
import { UserProfilePrivateError } from './errors';
import type {
  UpdateProfileCommand,
  UpdateSettingsCommand,
  UserRankingSummary,
} from './types/user-commands';
import type { UserAnalytics } from './types/user-analytics';
import { USER_REPOSITORY_PORT, type UserRepositoryPort } from './ports/user-repository.port';
import { UserNotFoundError } from './errors';
import type { ListUserActivityQuery } from './types/list-user-activity.query';
import {
  PROFILE_AVATAR_URL_MAX_LENGTH,
  PROFILE_BIO_MAX_LENGTH,
  PROFILE_DISPLAY_NAME_MAX_LENGTH,
} from './constants/user.domain-constants';
import { projectLevel } from './types/level.types';
import {
  USER_DOMAIN_EVENT_BUS,
  type UserDomainEventBusPort,
} from './events/user-domain-event-bus.port';
import { UserProfileUpdatedEvent, UserSettingsUpdatedEvent } from './events/user-domain.events';
import { AuditLogService } from '@/common/audit/audit-log.service';

export const USER_DOMAIN_SERVICE = Symbol('USER_DOMAIN_SERVICE');

@Injectable()
export class UserDomainService {
  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly userRepository: UserRepositoryPort,
    @Inject(USER_DOMAIN_EVENT_BUS)
    private readonly eventBus: UserDomainEventBusPort,
    private readonly auditLogService: AuditLogService,
    @InjectPinoLogger(UserDomainService.name) private readonly logger: PinoLogger,
  ) {}

  async getMe(userId: string): Promise<UserMeRow> {
    const user = await this.userRepository.findMeById(userId);

    if (!user) {
      this.logger.warn({ event: 'user_get_me_not_found', userId });
      throw new UserNotFoundError();
    }

    return user;
  }

  async getUserByUsername(username: string): Promise<UserLookupRow> {
    const row = await this.userRepository.findByUsername(username);
    if (!row) {
      this.logger.warn({
        event: 'user_lookup_by_username_not_found',
        username,
      });
      throw new UserNotFoundError();
    }
    return row;
  }

  async isUserProfilePublic(targetUserId: string): Promise<boolean> {
    const settings = await this.userRepository.findUserPrivacyFlags(targetUserId);
    return settings?.isPublic ?? true;
  }

  async getUserPrivacyFlags(targetUserId: string) {
    return this.userRepository.findUserPrivacyFlags(targetUserId);
  }

  async assertProfileVisible(targetUserId: string, requesterId: string | null): Promise<void> {
    const user = await this.userRepository.findMeById(targetUserId);
    if (!user) {
      throw new UserNotFoundError();
    }
    if (requesterId !== null && requesterId === targetUserId) return;

    const isPublic = await this.isUserProfilePublic(targetUserId);
    if (!isPublic) {
      throw new UserProfilePrivateError(targetUserId);
    }
  }

  async assertPrivacyFlag(
    targetUserId: string,
    requesterId: string | null,
    flag: 'showStatistics' | 'showAchievements' | 'showActivity' | 'showTournamentActivity',
  ): Promise<void> {
    const user = await this.userRepository.findMeById(targetUserId);
    if (!user) {
      throw new UserNotFoundError();
    }
    if (requesterId !== null && requesterId === targetUserId) return;

    const flags = await this.userRepository.findUserPrivacyFlags(targetUserId);
    // Schema defaults apply when no settings row exists.
    const allowed = flags?.[flag] ?? true;
    if (!allowed) {
      throw new UserProfilePrivateError(targetUserId);
    }
  }

  async getUserRanking(userId: string, requesterId: string | null): Promise<UserRankingSummary> {
    await this.assertPrivacyFlag(userId, requesterId, 'showStatistics');

    let ranking = await this.userRepository.getUserRanking(userId);

    if (!ranking) {
      void this.logger.warn({ event: 'user_ranking_not_found_creating', userId });
      const created: UserRankingRow = await this.userRepository.createUserRanking(userId);
      ranking = created;
    }

    return {
      userId: ranking.userId,
      globalRank: ranking.globalRank,
      totalScore: ranking.totalScore,
      level: projectLevel(ranking.totalScore).level,
      updatedAt: ranking.updatedAt,
    };
  }

  async getUserAnalytics(userId: string, requesterId: string | null): Promise<UserAnalytics> {
    await this.assertPrivacyFlag(userId, requesterId, 'showStatistics');

    return await this.userRepository.getUserAnalytics(userId);
  }

  async updateProfile(userId: string, command: UpdateProfileCommand): Promise<UserMeRow> {
    const patch: {
      displayName?: string | null;
      bio?: string | null;
      avatarPublicId?: string | null;
      avatarUrl?: string | null;
    } = {};

    if ('displayName' in command && command.displayName !== undefined) {
      patch.displayName = command.displayName?.trim() ?? null;
    }

    if ('bio' in command && command.bio !== undefined) {
      patch.bio = command.bio?.trim() ?? null;
    }

    if ('avatarPublicId' in command && command.avatarPublicId !== undefined) {
      patch.avatarPublicId = command.avatarPublicId?.trim() ?? null;
    }

    if ('avatarUrl' in command && command.avatarUrl !== undefined) {
      patch.avatarUrl = command.avatarUrl?.trim() ?? null;
    }

    if (Object.keys(patch).length === 0) {
      return this.getMe(userId);
    }

    if (patch.displayName !== undefined && patch.displayName !== null) {
      if (
        patch.displayName.length < 1 ||
        patch.displayName.length > PROFILE_DISPLAY_NAME_MAX_LENGTH
      ) {
        throw new BadRequestException({
          code: 'PROFILE_DISPLAY_NAME_LENGTH_OUT_OF_RANGE',
          message: `displayName length must be between 1 and ${PROFILE_DISPLAY_NAME_MAX_LENGTH} characters after trimming`,
          field: 'displayName',
        });
      }
    }

    if (patch.bio !== undefined && patch.bio !== null) {
      if (patch.bio.length > PROFILE_BIO_MAX_LENGTH) {
        throw new BadRequestException({
          code: 'PROFILE_BIO_LENGTH_EXCEEDED',
          message: `bio length must be at most ${PROFILE_BIO_MAX_LENGTH} characters after trimming`,
          field: 'bio',
        });
      }
    }

    if (patch.avatarUrl !== undefined && patch.avatarUrl !== null) {
      if (patch.avatarUrl.length > PROFILE_AVATAR_URL_MAX_LENGTH) {
        throw new BadRequestException({
          code: 'PROFILE_AVATAR_URL_LENGTH_EXCEEDED',
          message: `avatarUrl length must be at most ${PROFILE_AVATAR_URL_MAX_LENGTH} characters after trimming`,
          field: 'avatarUrl',
        });
      }
    }

    const nowIso = new Date().toISOString();
    const updated = await this.userRepository.updateProfile(userId, patch, nowIso);

    if (!updated) {
      this.logger.warn({ event: 'user_profile_update_not_found', userId });
      throw new UserNotFoundError();
    }

    this.logger.info({ event: 'user_profile_updated', userId });

    this.eventBus.emitProfileUpdated(
      new UserProfileUpdatedEvent(
        userId,
        Object.keys(patch) as ('displayName' | 'bio' | 'avatarPublicId' | 'avatarUrl')[],
        nowIso,
      ),
    );

    try {
      await this.auditLogService.record({
        eventType: 'user.profile.updated',
        domain: 'user',
        action: 'profile.updated',
        actorId: userId,
        subjectUserId: userId,
        metadata: {
          changedFields: Object.keys(patch),
        },
        createdAt: nowIso,
      });
    } catch (error) {
      this.logger.error({
        event: 'user_profile_audit_write_failed',
        userId,
        message: error instanceof Error ? error.message : 'unknown',
      });
    }

    return updated;
  }

  async updateSettings(userId: string, command: UpdateSettingsCommand): Promise<UserMeRow> {
    const nowIso = new Date().toISOString();

    let updated: UserMeRow | null;

    if (command.preferences !== undefined) {
      updated = await this.userRepository.updatePreferences(userId, command.preferences, nowIso);
      if (!updated) {
        this.logger.warn({ event: 'user_preferences_update_not_found', userId });
        throw new UserNotFoundError();
      }
    } else {
      updated = await this.userRepository.findMeById(userId);
      if (!updated) {
        this.logger.warn({ event: 'user_preferences_update_not_found', userId });
        throw new UserNotFoundError();
      }
    }

    if (command.privacy !== undefined) {
      const afterPrivacy = await this.userRepository.updatePrivacy(userId, command.privacy, nowIso);
      if (!afterPrivacy) {
        this.logger.warn({ event: 'user_privacy_update_not_found', userId });
        throw new UserNotFoundError();
      }
      // The privacy update re-assembled the row; prefer the freshest copy.
      updated = afterPrivacy;
    }

    this.logger.info({
      event: 'user_settings_updated',
      userId,
      changedFields: {
        preferences: command.preferences !== undefined,
        privacy: command.privacy !== undefined,
      },
    });

    this.eventBus.emitSettingsUpdated(new UserSettingsUpdatedEvent(userId, nowIso));

    return updated;
  }

  async listUserActivity(
    userId: string,
    query: ListUserActivityQuery,
  ): Promise<{
    items: UserActivityRow[];
    limit: number;
    hasNextPage: boolean;
    nextCursor: { createdAt: string; eventId: string } | null;
  }> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ?? null;

    const rows = await this.userRepository.listUserActivity({
      userId,
      limit,
      cursor,
    });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const lastItem = items.at(-1);

    return {
      items,
      limit,
      hasNextPage,
      nextCursor:
        hasNextPage && lastItem
          ? { createdAt: lastItem.createdAt, eventId: lastItem.eventId }
          : null,
    };
  }
}
