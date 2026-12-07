import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiParam, ApiOkResponse, ApiQuery, ApiBody } from '@nestjs/swagger';
import { Public } from '@/common/decorators/public.decorator';
import { Transactional } from '@/common/interceptors/transactional.interceptor';
import { ApiAuthAction, ApiAuthActionNoContent } from '@/common/swagger/swagger-decorators';
import {
  ApiOkResource,
  ApiCreatedResource,
  ApiOkResourceList,
  ApiOkResourceArray,
} from '@/common/swagger/api-ok';
import { SocialApplicationService } from '@/modules/social/application/social-application.service';
import { SocialPresenter } from '../presenters/social.presenter';
import {
  FriendRequestDto,
  FriendDto,
  RelationshipStatusDto,
  BlockedUserDto,
  SearchableUserDto,
  FriendLeaderboardDto,
  MutualFriendItemDto,
  MessageResponseDto,
} from '@/modules/social/dto/response';
import {
  GetSearchSuggestionsQueryDto,
  GetMutualFriendsQueryDto,
  GetUsersSearchQueryDto,
  RespondFriendRequestDto,
  BlockUserDto,
} from '@/modules/social/dto/request';
import { SOCIAL_THROTTLE } from './throttle.constants';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { CurrentUser } from '@/common/decorators/current-user.decorator';

const throttle = (bucket: keyof typeof SOCIAL_THROTTLE): MethodDecorator =>
  Throttle({ default: SOCIAL_THROTTLE[bucket] });

@ApiTags('social')
@Controller('social')
export class SocialController {
  constructor(
    private readonly socialService: SocialApplicationService,
    private readonly presenter: SocialPresenter,
  ) {}

  // ─── Search ────────────────────────────────────────────────────────────────

  @throttle('searchUsernameSuggestions')
  @Get('search/suggestions')
  @Public()
  @ApiOperation({ summary: 'Get username search suggestions' })
  @ApiOkResponse({
    description: 'Username suggestions returned',
    schema: {
      allOf: [
        { $ref: '#/components/schemas/WrappedDto' },
        {
          properties: {
            data: {
              type: 'array',
              items: { type: 'string' },
              example: ['anh', 'annguyen', 'andrew'],
            },
          },
        },
      ],
    },
  })
  async getSearchSuggestions(@Query() query: GetSearchSuggestionsQueryDto) {
    const suggestions = await this.socialService.searchUsernameSuggestions(
      query.q,
      query.limit ?? 10,
    );
    return this.presenter.searchUsernameSuggestions(suggestions);
  }

  @throttle('searchUsers')
  @Get('users/search')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Search users by username' })
  @ApiOkResourceArray(SearchableUserDto, { description: 'Search results returned' })
  @ApiQuery({ name: 'q', description: 'Search query', schema: { type: 'string' } })
  @ApiQuery({
    name: 'limit',
    description: 'Maximum number of results',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
  })
  searchUsers(@CurrentUser() user: JwtPayload, @Query() dto: GetUsersSearchQueryDto) {
    return this.socialService
      .searchUsers(user, dto.q, dto.limit)
      .then((result) => this.presenter.searchUsers(result));
  }

  // ─── Friend Leaderboard ────────────────────────────────────────────────────

  @throttle('getFriendLeaderboard')
  @Get('friends/leaderboard')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Get friend leaderboard' })
  @ApiOkResource(FriendLeaderboardDto, { description: 'Friend leaderboard returned' })
  async getFriendLeaderboard(
    @CurrentUser() user: JwtPayload,
    @Query('period', new DefaultValuePipe('weekly')) period: string,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
  ) {
    if (period !== 'weekly' && period !== 'monthly' && period !== 'all_time') {
      throw new BadRequestException('period must be one of: weekly, monthly, all_time');
    }
    if (limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be between 1 and 100');
    }
    const raw = await this.socialService.getFriendLeaderboard(user, period, limit);
    return this.presenter.getFriendLeaderboard(raw);
  }

  // ─── Friend Requests ──────────────────────────────────────────────────────

  @throttle('sendFriendRequest')
  @Transactional()
  @Post('friend-requests/:userId')
  @ApiOperation({ summary: 'Send a friend request' })
  @ApiAuthAction()
  @ApiCreatedResource(FriendRequestDto, { description: 'Friend request sent' })
  async sendFriendRequest(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) addresseeId: string,
  ) {
    return this.presenter.sendFriendRequest(
      await this.socialService.sendFriendRequest(user, addresseeId),
    );
  }

  @throttle('getPendingRequests')
  @Get('friend-requests/incoming')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Get incoming friend requests' })
  @ApiOkResourceArray(FriendRequestDto, {
    description: 'Incoming friend requests returned',
  })
  async getPendingRequests(@CurrentUser() user: JwtPayload) {
    return this.presenter.getPendingRequests(await this.socialService.getPendingRequests(user));
  }

  @throttle('getSentRequests')
  @Get('friend-requests/outgoing')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Get outgoing friend requests' })
  @ApiOkResourceArray(FriendRequestDto, {
    description: 'Outgoing friend requests returned',
  })
  async getSentRequests(@CurrentUser() user: JwtPayload) {
    return this.presenter.getSentRequests(await this.socialService.getSentRequests(user));
  }

  @throttle('respondFriendRequest')
  @Post('friend-requests/:friendshipId/respond')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Accept or decline a friend request' })
  @ApiAuthActionNoContent('Friend request responded to')
  @ApiBody({ type: RespondFriendRequestDto })
  async respondToFriendRequest(
    @CurrentUser() user: JwtPayload,
    @Param('friendshipId', new ParseUUIDPipe({ version: '7' })) friendshipId: string,
    @Body() dto: RespondFriendRequestDto,
  ): Promise<void> {
    await this.socialService.respondToFriendRequest(user, friendshipId, dto.accept);
  }

  @throttle('cancelFriendRequest')
  @Delete('friend-requests/:friendshipId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Cancel a sent friend request' })
  @ApiAuthActionNoContent('Friend request cancelled')
  async cancelFriendRequest(
    @CurrentUser() user: JwtPayload,
    @Param('friendshipId', new ParseUUIDPipe({ version: '7' })) friendshipId: string,
  ): Promise<void> {
    await this.socialService.cancelFriendRequest(user, friendshipId);
  }

  // ─── Friends ─────────────────────────────────────────────────────────────

  @throttle('getFriendsOfUser')
  @Get('friends/:userId')
  @ApiAuthAction()
  @ApiOperation({ summary: "Get another user's friends" })
  @ApiOkResourceList(FriendDto, 'cursor', { description: 'Friends returned' })
  @ApiParam({
    name: 'userId',
    description: 'Target user identifier',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  async getFriendsOfUser(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) targetUserId: string,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('cursor') cursor?: string,
  ) {
    if (limit < 1 || limit > 100) {
      throw new BadRequestException('limit must be between 1 and 100');
    }
    return this.presenter.getFriendsOfUser(
      await this.socialService.getFriendsOfUser(user.sub, targetUserId, limit, cursor ?? null),
    );
  }

  @throttle('removeFriend')
  @Delete('friends/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a friend' })
  @ApiAuthActionNoContent('Friend removed')
  @ApiParam({
    name: 'userId',
    description: 'Friend user identifier',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  async removeFriend(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) friendId: string,
  ): Promise<void> {
    await this.socialService.removeFriend(user, friendId);
  }

  @throttle('getMutualFriends')
  @Get('users/:userId/mutual-friends')
  @ApiAuthAction()
  @ApiOperation({
    summary: 'Get mutual friends',
    description:
      'Returns a paginated list of friends shared between the authenticated user and the specified user, ordered alphabetically by username.',
  })
  @ApiParam({
    name: 'userId',
    description: 'Target user identifier',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  @ApiOkResourceList(MutualFriendItemDto, 'cursor', {
    description: 'Paginated mutual friends returned',
  })
  async getMutualFriends(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) targetUserId: string,
    @Query() query: GetMutualFriendsQueryDto,
  ) {
    return this.presenter.getMutualFriends(
      await this.socialService.getMutualFriends(
        user,
        targetUserId,
        query.cursor ?? null,
        query.limit ?? 20,
      ),
    );
  }

  // ─── Blocking ────────────────────────────────────────────────────────────

  @throttle('blockUser')
  @Post('block/:userId')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Block a user' })
  @ApiAuthAction()
  @ApiCreatedResource(MessageResponseDto, { description: 'User blocked' })
  @ApiParam({
    name: 'userId',
    description: 'User to block',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  @ApiBody({ type: BlockUserDto, description: 'Optional reason for blocking' })
  async blockUser(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) blockedId: string,
    @Body() dto: BlockUserDto,
  ) {
    await this.socialService.blockUser(user, blockedId, dto.reason);
    return this.presenter.blockUser({ message: 'User blocked' });
  }

  @throttle('unblockUser')
  @Delete('block/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Unblock a user' })
  @ApiAuthActionNoContent('User unblocked')
  @ApiParam({
    name: 'userId',
    description: 'User to unblock',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  async unblockUser(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) blockedId: string,
  ): Promise<void> {
    await this.socialService.unblockUser(user, blockedId);
  }

  @throttle('getBlockedUsers')
  @Get('blocked')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Get blocked users' })
  @ApiOkResourceArray(BlockedUserDto, { description: 'Blocked users returned' })
  async getBlockedUsers(@CurrentUser() user: JwtPayload) {
    return this.presenter.getBlockedUsers(await this.socialService.getBlockedUsers(user));
  }

  // ─── Relationship ───────────────────────────────────────────────────────

  @throttle('getRelationshipStatus')
  @Get('relationship/:userId')
  @ApiAuthAction()
  @ApiOperation({ summary: 'Get relationship status with a user' })
  @ApiOkResource(RelationshipStatusDto, { description: 'Relationship status returned' })
  @ApiParam({
    name: 'userId',
    description: 'Target user identifier',
    format: 'uuid',
    example: '660e8400-e29b-71d4-a716-446655440000',
  })
  async getRelationshipStatus(
    @CurrentUser() user: JwtPayload,
    @Param('userId', new ParseUUIDPipe({ version: '7' })) targetId: string,
  ) {
    return this.presenter.getRelationshipStatus(
      await this.socialService.getRelationshipStatus(user, targetId),
    );
  }
}
