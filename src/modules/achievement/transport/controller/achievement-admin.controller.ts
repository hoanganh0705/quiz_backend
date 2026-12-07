import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { ACHIEVEMENT_THROTTLE_VALUES } from '@/core/config/achievement-throttle.config';

import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { PaginationQueryDto } from '@/common/dto/pagination-query.dto';
import { ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';
import { ApiAuth, ApiForbidden } from '@/common/swagger/swagger-decorators';

import { AchievementApplicationService } from '../../application/achievement.application.service';
import {
  AdminAchievementHistoryItemDto,
  ReevaluateUserResponseDto,
} from '../../dto/response/achievement-admin-response.dto';
import { AchievementPresenter } from '../presenters/achievement.presenter';

@ApiTags('achievements')
@Controller('admin/achievements')
@ApiAuth()
export class AchievementAdminController {
  constructor(
    private readonly achievementApplicationService: AchievementApplicationService,
    private readonly presenter: AchievementPresenter,
  ) {}

  @Post('reevaluate/:userId')
  @Permissions(Permission.ACHIEVEMENT_ADMIN)
  @Throttle({ default: ACHIEVEMENT_THROTTLE_VALUES.reevaluateUser })
  @ApiForbidden()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'reevaluateUserBadges',
    summary: 'Re-evaluate all badges for a user',
    description:
      'Forces re-evaluation of every active badge for the specified user. Badges the user ' +
      'does not yet have will be checked against the rule engine. Use this to correct missed ' +
      'awards or retroactively grant badges after data fixes.',
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResource(ReevaluateUserResponseDto, { description: 'Re-evaluation completed' })
  async reevaluateUser(
    @Param('userId', new ParseUUIDPipe({ version: '7' })) userId: string,
    @CurrentUser('sub') actorId: string,
  ) {
    const result = await this.achievementApplicationService.reevaluateUserForController(
      userId,
      actorId,
    );
    return this.presenter.reevaluateUser(result);
  }

  @Get('reevaluate/:userId/history')
  @Permissions(Permission.ACHIEVEMENT_ADMIN)
  @Throttle({ default: ACHIEVEMENT_THROTTLE_VALUES.getUserHistory })
  @ApiForbidden()
  @ApiOperation({
    operationId: 'getUserAchievementHistory',
    summary: 'Get achievement history for a user (admin)',
  })
  @ApiParam({ name: 'userId', format: 'uuid' })
  @ApiOkResourceList(AdminAchievementHistoryItemDto, 'offset', {
    description: 'Achievement history returned',
  })
  async getUserHistory(
    @Param('userId', new ParseUUIDPipe({ version: '7' })) userId: string,
    @Query() query: PaginationQueryDto,
  ) {
    const items = await this.achievementApplicationService.getUserHistoryForController(
      userId,
      query,
    );
    return this.presenter.getUserHistory(items);
  }
}
