import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiAuth } from '@/common/swagger/swagger-decorators';

import { ReviewApplicationService } from '../../application/review.application.service';
import { HelpfulReviewDto, ReportReviewDto } from '../../dto/request';
import { ReviewPresenter } from '../presenters/review.presenter';
import {
  ApiGetReviewByIdResponses,
  ApiMarkReviewHelpfulResponses,
  ApiRemoveHelpfulVoteResponses,
  ApiReportReviewResponses,
} from '../swagger/review-swagger-decorators';

import { REVIEW_THROTTLE } from './throttle.constants';

import type { JwtPayload } from '@/common/guards/jwt.guard';

@ApiTags('reviews')
@Controller('reviews')
export class ReviewController {
  constructor(
    private readonly reviewApplicationService: ReviewApplicationService,
    private readonly presenter: ReviewPresenter,
  ) {}

  @Post(':reviewId/helpful')
  @ApiAuth()
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: {
      limit: REVIEW_THROTTLE.markReviewHelpful.limit,
      ttl: REVIEW_THROTTLE.markReviewHelpful.ttl,
    },
  })
  @ApiOperation({ summary: 'Mark a review as helpful' })
  @ApiMarkReviewHelpfulResponses()
  async markReviewHelpful(
    @Param('reviewId', new ParseUUIDPipe({ version: '7' })) reviewId: string,
    @CurrentUser() user: JwtPayload,
    @Body() payload: HelpfulReviewDto,
  ) {
    const result = await this.reviewApplicationService.markReviewHelpful(reviewId, payload, user);
    return this.presenter.markReviewHelpful(result);
  }

  @Delete(':reviewId/helpful')
  @ApiAuth()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({
    default: {
      limit: REVIEW_THROTTLE.removeHelpfulVote.limit,
      ttl: REVIEW_THROTTLE.removeHelpfulVote.ttl,
    },
  })
  @ApiOperation({ summary: 'Remove the helpful vote on a review' })
  @ApiRemoveHelpfulVoteResponses()
  async removeHelpfulVote(
    @Param('reviewId', new ParseUUIDPipe({ version: '7' })) reviewId: string,
    @CurrentUser() user: JwtPayload,
  ): Promise<void> {
    await this.reviewApplicationService.removeHelpfulVote(reviewId, user);
  }

  @Post(':reviewId/report')
  @ApiAuth()
  @HttpCode(HttpStatus.OK)
  @Throttle({
    default: {
      limit: REVIEW_THROTTLE.reportReview.limit,
      ttl: REVIEW_THROTTLE.reportReview.ttl,
    },
  })
  @ApiOperation({ summary: 'Report an inappropriate review' })
  @ApiReportReviewResponses()
  async reportReview(
    @Param('reviewId', new ParseUUIDPipe({ version: '7' })) reviewId: string,
    @CurrentUser() user: JwtPayload,
    @Body() payload: ReportReviewDto,
  ) {
    const result = await this.reviewApplicationService.reportReview(reviewId, user, payload);
    return this.presenter.reportReview(result);
  }

  @Get(':reviewId')
  @ApiAuth()
  @Throttle({
    default: { limit: REVIEW_THROTTLE.getReviewById.limit, ttl: REVIEW_THROTTLE.getReviewById.ttl },
  })
  @ApiOperation({ summary: 'Get a review by ID' })
  @ApiGetReviewByIdResponses()
  async getReviewById(@Param('reviewId', new ParseUUIDPipe({ version: '7' })) reviewId: string) {
    const result = await this.reviewApplicationService.getReviewById(reviewId);
    return this.presenter.getReviewById(result);
  }
}
