import { Controller, Get } from '@nestjs/common';
import {
  ApiOperation,
  ApiTags,
  ApiOkResponse,
  ApiInternalServerErrorResponse,
} from '@nestjs/swagger';
import { ApiAuth } from '@/common/swagger/swagger-decorators';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import { AttemptApplicationService } from '../../application/attempt.application.service';
import { UserAttemptStatsResponseDto } from '../../dto/response';

@ApiTags('users')
@Controller('users/me/quiz-history')
export class QuizHistoryController {
  constructor(private readonly attemptApplicationService: AttemptApplicationService) {}

  @Get('stats')
  @ApiAuth()
  @ApiOperation({
    summary: 'Get my quiz-history stats',
    description:
      'Returns aggregated stats for the authenticated user: total attempts, ' +
      'completed / abandoned counts, average score, total time spent, favorite ' +
      'category and tag, and the last attempt timestamp.',
  })
  @ApiOkResponse({
    description: 'Quiz history stats returned',
    type: UserAttemptStatsResponseDto,
  })
  @ApiInternalServerErrorResponse({ description: 'Internal server error' })
  async getMyQuizHistoryStats(
    @CurrentUser() user: JwtPayload,
  ): Promise<UserAttemptStatsResponseDto> {
    return this.attemptApplicationService.getMyAttemptStats(user);
  }
}
