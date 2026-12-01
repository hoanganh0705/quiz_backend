import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiAuth } from '@/common/swagger/swagger-decorators';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { ReviewApplicationService } from '../../application/review.application.service';
import { ListReportedReviewsQueryDto } from '../../dto/request';
import { CursorMapper } from '../../mappers/review-cursor.mapper';
import { ReviewPresenter } from '../presenters/review.presenter';
import {
  ApiGetMyReviewForQuizResponses,
  ApiListMyReportedReviewsResponses,
} from '../swagger/review-swagger-decorators';
import { REVIEW_THROTTLE } from './throttle.constants';

@ApiTags('users')
@Controller('users')
export class UserReviewController {
  constructor(
    private readonly reviewApplicationService: ReviewApplicationService,
    private readonly presenter: ReviewPresenter,
  ) {}

  @Get('me/reported-reviews')
  @ApiAuth()
  @Throttle({
    default: {
      limit: REVIEW_THROTTLE.listMyReportedReviews.limit,
      ttl: REVIEW_THROTTLE.listMyReportedReviews.ttl,
    },
  })
  @ApiOperation({ summary: 'List reviews reported by the authenticated user' })
  @ApiListMyReportedReviewsResponses()
  async listMyReportedReviews(
    @CurrentUser() user: JwtPayload,
    @Query() query: ListReportedReviewsQueryDto,
  ) {
    const result = await this.reviewApplicationService.listReportedReviews(user.sub, {
      limit: query.limit,
      cursor: query.cursor ? CursorMapper.parseReport(query.cursor) : null,
      status: query.status ?? null,
    });
    return this.presenter.listMyReportedReviews(result);
  }

  @Get('me/reviews/:quizId')
  @ApiAuth()
  @Throttle({
    default: {
      limit: REVIEW_THROTTLE.getMyQuizReview.limit,
      ttl: REVIEW_THROTTLE.getMyQuizReview.ttl,
    },
  })
  @ApiOperation({ summary: "Get the authenticated user's review for a specific quiz" })
  @ApiGetMyReviewForQuizResponses()
  async getMyReviewForQuiz(
    @Param('quizId', new ParseUUIDPipe({ version: '7' })) quizId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    const result = await this.reviewApplicationService.getMyQuizReview(quizId, user.sub);
    return this.presenter.getMyQuizReview(result);
  }
}
