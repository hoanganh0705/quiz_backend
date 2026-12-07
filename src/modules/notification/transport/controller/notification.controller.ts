import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiNotFoundResponse, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { NOTIFICATION_THROTTLE_VALUES } from '@/core/config/notification-throttle.config';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { JwtGuard } from '@/common/guards/jwt.guard';
import { Transactional } from '@/common/interceptors/transactional.interceptor';
import { ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';
import { ApiAuthAction, ApiAuthActionNoContent } from '@/common/swagger/swagger-decorators';
import { ProblemDetailDto } from '@/common/swagger/swagger-schemas';
import { isIsoDateString } from '@/common/utils/cursor.util';
import { isUuidV7 } from '@/common/utils/id-generator';

import { NotificationApplicationService } from '@/modules/notification/application/notification-application.service';
import { GetNotificationsQueryDto, UpdatePreferencesDto } from '@/modules/notification/dto/request';
import {
  NotificationPreferencesResponseDto,
  NotificationResponseDto,
  UnreadCountResponseDto,
} from '@/modules/notification/dto/response';

import { NotificationPresenter } from '../presenters/notification.presenter';
import {
  deleteNotificationNotFoundExample,
  markAsReadNotFoundExample,
  markAsUnreadNotFoundExample,
} from '../swagger/examples/errors.examples';
import {
  NOTIFICATION_LIST_EXAMPLE,
  NOTIFICATION_PREFERENCES_EXAMPLE,
  NOTIFICATION_PREFERENCES_UPDATE_EXAMPLE,
  NOTIFICATION_UNREAD_COUNT_EXAMPLE,
} from '../swagger/examples/notification.examples';

import type { JwtPayload } from '@/common/guards/jwt.guard';

@ApiTags('notifications')
@Controller('notifications')
@UseGuards(JwtGuard)
export class NotificationController {
  constructor(
    private readonly notificationService: NotificationApplicationService,
    private readonly presenter: NotificationPresenter,
  ) {}

  @Get()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.listNotifications })
  @ApiAuthAction({
    summary: 'List notifications',
    description: 'Returns cursor-paginated notifications for the authenticated user.',
    operationId: 'getNotifications',
  })
  @ApiOkResourceList(NotificationResponseDto, 'cursor', {
    description:
      'Cursor-paginated list of notifications. The `unreadCount` is no longer carried ' +
      'inside this payload — call `GET /notifications/unread-count` for that.',
    example: NOTIFICATION_LIST_EXAMPLE,
  })
  async getNotifications(
    @CurrentUser() user: JwtPayload,
    @Query() query: GetNotificationsQueryDto,
  ) {
    let parsedCursor: { createdAt: string; notificationId: string } | null = null;
    const limit = query.limit ?? 20;

    if (query.cursor) {
      let raw: unknown;
      try {
        raw = JSON.parse(Buffer.from(query.cursor, 'base64').toString('utf8'));
      } catch {
        throw new BadRequestException('Invalid cursor parameter');
      }

      if (
        typeof raw !== 'object' ||
        raw === null ||
        !isIsoDateString((raw as Record<string, unknown>).createdAt) ||
        !isUuidV7((raw as Record<string, unknown>).notificationId)
      ) {
        throw new BadRequestException('Invalid cursor parameter');
      }

      parsedCursor = {
        createdAt: (raw as { createdAt: string }).createdAt,
        notificationId: (raw as { notificationId: string }).notificationId,
      };
    }

    const result = await this.notificationService.getNotifications(
      user,
      limit,
      parsedCursor,
      query.unreadOnly,
      query.includeArchived,
      query.type,
      query.fromDate,
      query.toDate,
    );

    return this.presenter.getNotifications(result);
  }

  @Get('unread-count')
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.getUnreadCount })
  @ApiAuthAction({
    summary: 'Get unread notification count',
    operationId: 'getUnreadCount',
  })
  @ApiOkResource(UnreadCountResponseDto, {
    description: 'Unread notification count',
    example: NOTIFICATION_UNREAD_COUNT_EXAMPLE,
  })
  async getUnreadCount(@CurrentUser() user: JwtPayload) {
    const count = await this.notificationService.getUnreadCount(user);
    return this.presenter.getUnreadCount({ count });
  }

  @Get('preferences')
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.getPreferences })
  @ApiAuthAction({
    summary: 'Get notification preferences',
    operationId: 'getNotificationPreferences',
  })
  @ApiOkResource(NotificationPreferencesResponseDto, {
    description: 'Notification preferences',
    example: NOTIFICATION_PREFERENCES_EXAMPLE,
  })
  async getPreferences(@CurrentUser() user: JwtPayload) {
    const result = await this.notificationService.getOrCreatePreferences(user);
    return this.presenter.getPreferences(result);
  }

  @Patch('preferences')
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.updatePreferences })
  @ApiAuthAction({
    summary: 'Update notification preferences',
    operationId: 'updateNotificationPreferences',
  })
  @ApiOkResource(NotificationPreferencesResponseDto, {
    description: 'Notification preferences',
    example: NOTIFICATION_PREFERENCES_UPDATE_EXAMPLE,
  })
  async updatePreferences(
    @CurrentUser() user: JwtPayload,
    @Body() updateDto: UpdatePreferencesDto,
  ) {
    const result = await this.notificationService.updatePreferences(user, updateDto);
    return this.presenter.updatePreferences(result);
  }

  @Post(':notificationId/read')
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.markAsRead })
  @ApiAuthActionNoContent('Notification marked as read')
  @ApiParam({
    name: 'notificationId',
    type: String,
    format: 'uuid',
    description: 'Notification UUID',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNotFoundResponse({
    description:
      'No notification exists with this `notificationId` for the authenticated user. ' +
      '`notificationApplicationService.markAsRead` throws `NotificationNotFoundError` ' +
      'which `GlobalExceptionFilter` emits as RFC 7807 `ProblemDetailDto` with ' +
      "`extensions.code = 'NOTIFICATION_NOT_FOUND'`.",
    type: ProblemDetailDto,
    example: markAsReadNotFoundExample,
  })
  async markAsRead(
    @Param('notificationId', new ParseUUIDPipe({ version: '7' })) notificationId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.notificationService.markAsRead(notificationId, user);
  }

  @Post(':notificationId/unread')
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.markAsUnread })
  @ApiAuthActionNoContent('Notification marked as unread')
  @ApiParam({
    name: 'notificationId',
    type: String,
    format: 'uuid',
    description: 'Notification UUID',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNotFoundResponse({
    description:
      'No notification exists with this `notificationId` for the authenticated user. ' +
      '`notificationApplicationService.markAsUnread` throws `NotificationNotFoundError` ' +
      'which `GlobalExceptionFilter` emits as RFC 7807 `ProblemDetailDto` with ' +
      "`extensions.code = 'NOTIFICATION_NOT_FOUND'`.",
    type: ProblemDetailDto,
    example: markAsUnreadNotFoundExample,
  })
  async markAsUnread(
    @Param('notificationId', new ParseUUIDPipe({ version: '7' })) notificationId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.notificationService.markAsUnread(notificationId, user);
  }

  @Post('read-all')
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.markAllAsRead })
  @ApiAuthActionNoContent('All notifications marked as read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAllAsRead(@CurrentUser() user: JwtPayload): Promise<void> {
    await this.notificationService.markAllAsRead(user);
  }

  @Delete()
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.deleteReadNotifications })
  @ApiAuthActionNoContent('All notifications deleted')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteAllNotifications(@CurrentUser() user: JwtPayload): Promise<void> {
    await this.notificationService.deleteAllNotifications(user);
  }

  @Delete(':notificationId')
  @Transactional()
  @Throttle({ default: NOTIFICATION_THROTTLE_VALUES.deleteNotification })
  @ApiAuthActionNoContent('Notification deleted')
  @ApiParam({
    name: 'notificationId',
    type: String,
    format: 'uuid',
    description: 'Notification UUID',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNotFoundResponse({
    description:
      'No notification exists with this `notificationId` for the authenticated user. ' +
      '`notificationApplicationService.deleteNotification` throws `NotificationNotFoundError` ' +
      'which `GlobalExceptionFilter` emits as RFC 7807 `ProblemDetailDto` with ' +
      "`extensions.code = 'NOTIFICATION_NOT_FOUND'`.",
    type: ProblemDetailDto,
    example: deleteNotificationNotFoundExample,
  })
  async deleteNotification(
    @Param('notificationId', new ParseUUIDPipe({ version: '7' })) notificationId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.notificationService.deleteNotification(notificationId, user);
  }
}
