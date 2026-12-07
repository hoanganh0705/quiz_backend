import { Controller, Get } from '@nestjs/common';
import { ApiInternalServerErrorResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ApiOkResource } from '@/common/swagger/api-ok';
import { ApiAuth } from '@/common/swagger/swagger-decorators';

import { AttemptApplicationService } from '../../application/attempt.application.service';
import { UserAttemptStatsResponseDto } from '../../dto/response';
import { AttemptPresenter } from '../presenters/attempt.presenter';

import type { JwtPayload } from '@/common/guards/jwt.guard';

@ApiTags('users')
@Controller('users/me/quiz-history')
export class QuizHistoryController {
  constructor(
    private readonly attemptApplicationService: AttemptApplicationService,
    private readonly attemptPresenter: AttemptPresenter,
  ) {}

  @Get('stats')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my quiz-history stats',
    description:
      'Returns aggregated stats for the authenticated user: total attempts, ' +
      'completed / abandoned counts, average score, total time spent, favorite ' +
      'category and tag, and the last attempt timestamp.',
  })
  @ApiOkResource(UserAttemptStatsResponseDto, {
    description: 'Quiz history stats returned',
  })
  @ApiInternalServerErrorResponse({ description: 'Internal server error' })
  async getMyQuizHistoryStats(@CurrentUser() user: JwtPayload) {
    const stats = await this.attemptApplicationService.getMyAttemptStats(user);
    return this.attemptPresenter.getMyAttemptStats(stats);
  }
}
