import { Body, Controller, HttpCode, HttpStatus, Param, Patch } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { Permissions } from '@/common/authorization/decorators/permissions.decorator';
import { Permission } from '@/common/authorization/permissions';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { ParseUUIDOrSlugPipe } from '@/common/pipes/parse-uuid-or-slug.pipe';
import { ApiOkResource } from '@/common/swagger/api-ok';

import { QuizApplicationService } from '../../application/quiz.application.service';
import { AdminUpdateQuizDto } from '../../dto/request/admin-update-quiz.dto';
import { QuizResponseDto } from '../../dto/response/quiz-response.dto';
import { QuizPresenter } from '../presenters/quiz.presenter';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { ApiResponseEnvelope } from '@/common/responses/api-response';

@ApiTags('admin-quizzes')
@Controller('admin/quizzes')
@Permissions(Permission.QUIZ_VERIFY)
export class QuizAdminController {
  constructor(
    private readonly quizApplicationService: QuizApplicationService,
    private readonly presenter: QuizPresenter,
  ) {}

  @Patch(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Admin-only update of privileged quiz fields',
    description:
      'Allows admins to flip the `isFeatured` and `isHidden` flags without going through ' +
      'the regular creator-side update endpoint, which intentionally strips those fields.',
  })
  @ApiOkResource(QuizResponseDto, { description: 'Quiz updated.' })
  @ApiBadRequestResponse({ description: 'Invalid payload.' })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid credentials.' })
  @ApiForbiddenResponse({ description: 'Caller lacks the QUIZ_VERIFY permission.' })
  @ApiNotFoundResponse({ description: 'Quiz not found.' })
  async adminUpdate(
    @CurrentUser() admin: JwtPayload,
    @Param('id', new ParseUUIDOrSlugPipe()) id: string,
    @Body() body: AdminUpdateQuizDto,
  ): Promise<ApiResponseEnvelope<QuizResponseDto>> {
    const result = await this.quizApplicationService.adminUpdatePrivilegedFields({
      actor: admin,
      quizIdOrSlug: id,
      isFeatured: body.isFeatured,
      isHidden: body.isHidden,
    });
    return this.presenter.updateQuiz(result);
  }
}
