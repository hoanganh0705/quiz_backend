import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, OptionalCurrentUser } from '@/common/decorators/current-user.decorator';
import { Public } from '@/common/decorators/public.decorator';
import { ApiAuth } from '@/common/swagger/swagger-decorators';
import { ListQuizzesQueryDto } from '@/modules/quiz/dto/request/list-quizzes-query.dto';
import { RecentlyPlayedQuizzesService } from '../../application/recently-played-quizzes.service';
import { RecentlyPlayedQuizzesResponseDto } from '../../dto/response/recently-played-quizzes.dto';
import { RecentlyPlayedCursorMapper } from '../../mappers/recently-played-cursor.mapper';
import { UserProfileBundleService } from '../../application/user-profile-bundle.service';
import { UserProfileBundleResponseDto } from '../../dto/response/user-profile-bundle.dto';
import { ListUserActivityQueryDto } from '../../dto/request/list-user-activity-query.dto';
import { UpdateMeDto } from '../../dto/request/update-me.dto';
import { UpdateMeSettingsDto } from '../../dto/request/update-me-settings.dto';
import { UserApplicationService } from '../../application/user.application.service';
import { UserPresenter } from '../presenters/user.presenter';
import { QUIZ_LISTING_PORT, type QuizListingPort } from '@/modules/quiz/domain/analytics';
import {
  ApiBadRequestAndInternal,
  ApiInternalError,
  ApiNotFoundBadRequestInternal,
  ApiNotFoundAndInternal,
  ApiUserActivityResponse,
  ApiUserAnalyticsResponse,
  ApiUserIdParam,
  ApiUserLookupResponse,
  ApiUserMeResponse,
  ApiUserMeUpdatedResponse,
  ApiUserQuizListResponse,
  ApiUserRankingResponse,
  ApiUserSettingsUpdatedResponse,
} from '../swagger/user-swagger-decorators';
import { ApiOkResource, ApiOkResourceList } from '@/common/swagger/api-ok';

@ApiTags('users')
@Controller('users')
export class UserController {
  constructor(
    private readonly userApplicationService: UserApplicationService,
    private readonly presenter: UserPresenter,
    @Inject(QUIZ_LISTING_PORT)
    private readonly quizListing: QuizListingPort,
    private readonly recentlyPlayedQuizzesService: RecentlyPlayedQuizzesService,
    private readonly userProfileBundleService: UserProfileBundleService,
  ) {}

  @Get('me/recently-played-quizzes')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my recently played quizzes',
    description:
      'Returns a cursor-paginated list of quizzes the authenticated user has completed, newest first. ' +
      'Replaces the client-side `recently_played_quizzes_v1` localStorage cache.',
  })
  @ApiOkResourceList(RecentlyPlayedQuizzesResponseDto, 'cursor', {
    description: 'Recent quizzes returned',
  })
  async getRecentlyPlayedQuizzes(
    @CurrentUser('sub') userId: string,
    @Query() query: ListQuizzesQueryDto,
  ) {
    let cursor: { playedAt: string; attemptId: string } | null = null;
    if (query.cursor) {
      try {
        cursor = RecentlyPlayedCursorMapper.parse(query.cursor);
      } catch {
        cursor = null;
      }
    }
    const limit = query.limit ?? 8;
    const result = await this.recentlyPlayedQuizzesService.getRecentlyPlayed(userId, {
      cursor,
      limit,
    });
    return this.presenter.getRecentlyPlayedQuizzes(result);
  }

  @Get('me')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my profile',
    description:
      "Returns the authenticated user's full profile. " +
      'For the slim identity payload (userId, username, email, role, isVerified) used to bootstrap ' +
      'the auth state on the client, use `GET /api/v1/auth/me` instead. ' +
      'The two endpoints are complementary, not interchangeable.',
  })
  @ApiUserMeResponse()
  @ApiInternalError()
  async me(@CurrentUser('sub') userId: string) {
    const result = await this.userApplicationService.getMe(userId);
    return this.presenter.getMe(result);
  }

  @Get('by-username/:username')
  @Public()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Resolve a username to a public user identity',
    description:
      'Returns the smallest projection needed to bootstrap a public profile page: ' +
      'userId, username, displayName, avatarUrl, isVerified. The route is anonymous on purpose — ' +
      'it powers the `/profile/[name]` deep-link where the client does not yet have a userId.',
  })
  @ApiUserLookupResponse()
  @ApiNotFoundAndInternal()
  async getUserByUsername(@Param('username') username: string) {
    const result = await this.userApplicationService.getUserByUsername(username);
    return this.presenter.getUserByUsername(result);
  }

  @Get('me/profile')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my profile bundle',
    description:
      'Returns the bundled payload for the authenticated user: summary, ' +
      'analytics, xp history, and recent activity. The endpoint is the ' +
      'one-shot payload the my-profile page consumes.',
  })
  @ApiOkResource(UserProfileBundleResponseDto, {
    description: 'Profile bundle returned',
  })
  async getMyProfileBundle(
    @CurrentUser('sub') userId: string,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const result = await this.userProfileBundleService.getBundleForCurrentUser(
      userId,
      acceptLanguage,
    );
    return this.presenter.getMyProfileBundle(result);
  }

  @Get('me/activity')
  @ApiAuth()
  @ApiOperation({
    summary: 'List my activity events',
    description:
      'Returns a cursor-paginated list of activity events for the authenticated user. ' +
      'Honours the `showActivity` privacy flag (403 when the flag is false and the requester ' +
      'is not the owner).',
  })
  @ApiUserActivityResponse()
  @ApiBadRequestAndInternal()
  async listMyActivity(
    @CurrentUser('sub') userId: string,
    @Query() query: ListUserActivityQueryDto,
  ) {
    const result = await this.userApplicationService.listMyActivity(userId, {
      limit: query.limit,
      cursor: query.cursor,
    });
    return this.presenter.listMyActivity(result);
  }

  @Get('me/ranking')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my ranking',
    description: "Returns the authenticated user's global ranking.",
  })
  @ApiUserRankingResponse()
  @ApiInternalError()
  async getMyRanking(@CurrentUser('sub') userId: string) {
    const result = await this.userApplicationService.getUserRanking(userId, userId);
    return this.presenter.getUserRanking(result);
  }

  @Get('me/analytics')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my analytics',
    description: "Returns the authenticated user's aggregate analytics summary.",
  })
  @ApiUserAnalyticsResponse()
  @ApiInternalError()
  async getMyAnalytics(@CurrentUser('sub') userId: string) {
    const result = await this.userApplicationService.getUserAnalytics(userId, userId);
    return this.presenter.getUserAnalytics(result);
  }

  @Patch('me')
  @ApiAuth()
  @ApiOperation({
    summary: 'Update my profile',
    description:
      "Updates the authenticated user's profile fields. Pass `null` (or a blank string) to clear `displayName`, `bio`, or `avatarUrl`.",
  })
  @ApiUserMeUpdatedResponse()
  @ApiBadRequestAndInternal()
  async updateMe(@CurrentUser('sub') userId: string, @Body() payload: UpdateMeDto) {
    const result = await this.userApplicationService.updateProfile(userId, payload);
    return this.presenter.updateMe(result);
  }

  @Patch('me/settings')
  @ApiAuth()
  @ApiOperation({
    summary: 'Update my settings',
    description: "Replaces the authenticated user's preference object.",
  })
  @ApiUserSettingsUpdatedResponse()
  @ApiBadRequestAndInternal()
  async updateMeSettings(@CurrentUser('sub') userId: string, @Body() payload: UpdateMeSettingsDto) {
    const result = await this.userApplicationService.updateSettings(userId, payload);
    return this.presenter.updateMeSettings(result);
  }

  @Get(':userId/quizzes')
  @ApiUserIdParam()
  @ApiAuth()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary: 'List quizzes created by a user',
    description: 'Returns a cursor-paginated list of quizzes created by the specified user.',
  })
  @ApiUserQuizListResponse()
  @ApiNotFoundBadRequestInternal()
  async listUserQuizzes(
    @Param('userId', new ParseUUIDPipe({ version: '7' })) userId: string,
    @Query() query: ListQuizzesQueryDto,
  ) {
    const result = await this.quizListing.listQuizzesByCreator(userId, query);
    return this.presenter.listUserQuizzes(result);
  }

  @Get(':userId/profile')
  @Public()
  @ApiOperation({
    summary: 'Get a user profile bundle',
    description:
      'Returns the bundled payload for a public profile: summary, analytics, ' +
      'xp history, and recent activity. Honours the user’s privacy flags — ' +
      'private profiles return 403.',
  })
  @ApiUserIdParam()
  @ApiOkResource(UserProfileBundleResponseDto, {
    description: 'Profile bundle returned',
  })
  async getUserProfileBundle(
    @Param('userId', new ParseUUIDPipe({ version: '7' })) userId: string,
    @OptionalCurrentUser() user: { sub?: string } | undefined,
    @Headers('accept-language') acceptLanguage?: string,
  ) {
    const requesterId = user?.sub ?? userId;
    const result = await this.userProfileBundleService.getBundleForUser(
      userId,
      requesterId,
      acceptLanguage,
    );
    return this.presenter.getUserProfileBundle(result);
  }
}
