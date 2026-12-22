import { Injectable, Optional } from '@nestjs/common';

import { EntitlementService } from '@/modules/vip/application/entitlement.service';
import { VipRequiredPracticeMissedError } from '@/modules/vip/domain/errors/vip-domain.errors';
import { MS_PER_DAY } from '@/modules/vip/vip.constants';

import { AttemptCommandService } from '../domain/attempt-command.service';
import { AttemptQueryService } from '../domain/attempt-query.service';
import { AttemptValidationError } from '../domain/errors';
import { CheckMissedQuestionDto, StartAttemptDto } from '../dto/request';
import {
  AbandonAttemptResponseDto,
  AttemptAnswersResponseDto,
  AttemptListResponseDto,
  AttemptResponseDto,
  AttemptReviewResponseDto,
  CheckMissedQuestionResponseDto,
  CompleteAttemptResponseDto,
  PracticeMissedQuestionsResponseDto,
  SubmitAnswerResponseDto,
  UserAttemptStatsResponseDto,
} from '../dto/response';
import { AttemptCursorMapper } from '../mappers/attempt-cursor.mapper';
import { AttemptResponseMapper } from '../mappers/attempt-response.mapper';
import { AttemptStatusEnum } from '../types/attempt.types';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { AttemptListSortField } from '../mappers/attempt-cursor.mapper';

@Injectable()
export class AttemptApplicationService {
  constructor(
    private readonly attemptCommandService: AttemptCommandService,
    private readonly attemptQueryService: AttemptQueryService,
    private readonly attemptResponseMapper: AttemptResponseMapper,
    @Optional()
    private readonly entitlementService?: EntitlementService,
  ) {}

  async startAttempt(
    quizId: string,
    user: JwtPayload,
    payload: StartAttemptDto,
  ): Promise<AttemptResponseDto> {
    const attempt = await this.attemptCommandService.startAttempt(
      quizId,
      user,
      payload.contextType,
      payload.contextRefId ?? null,
    );

    const detail = await this.attemptQueryService.getAttemptById(attempt.attemptId, user);
    const answers = await this.attemptQueryService.getAnswersByAttemptId(attempt.attemptId);

    return this.attemptResponseMapper.toAttemptDetailResponse(detail, answers);
  }

  async getAttemptById(attemptId: string, user: JwtPayload): Promise<AttemptResponseDto> {
    const attempt = await this.attemptQueryService.getAttemptById(attemptId, user);
    const answers = await this.attemptQueryService.getAnswersByAttemptId(attemptId);

    return this.attemptResponseMapper.toAttemptDetailResponse(attempt, answers);
  }

  async submitAnswer(
    attemptId: string,
    questionId: string,
    selectedOptionId: string | null,
    timeTakenMs: number | null | undefined,
    user: JwtPayload,
  ): Promise<SubmitAnswerResponseDto> {
    const answer = await this.attemptCommandService.submitAnswer(
      attemptId,
      questionId,
      selectedOptionId,
      user,
      timeTakenMs,
    );

    return this.attemptResponseMapper.toSubmitAnswerResponse(answer);
  }

  async abandonAttempt(attemptId: string, user: JwtPayload): Promise<AbandonAttemptResponseDto> {
    const abandoned = await this.attemptCommandService.abandonAttempt(attemptId, user);

    return {
      attemptId: abandoned.attemptId,
      status: abandoned.status as AttemptStatusEnum,
      finishedAt: abandoned.finishedAt ?? new Date().toISOString(),
      message: 'Attempt abandoned successfully',
    };
  }

  async listMyAttempts(
    user: JwtPayload,
    params: {
      limit: number;
      cursor?: string;
      status?: 'started' | 'completed' | 'abandoned';
      quizId?: string;
      categoryId?: string;
      fromDate?: string;
      toDate?: string;
      sortBy?: AttemptListSortField;
    },
  ): Promise<AttemptListResponseDto> {
    const sortBy = params.sortBy ?? 'createdAt';
    const cursor = params.cursor ? AttemptCursorMapper.parse(params.cursor, sortBy) : null;

    const historyWindowDays = this.entitlementService
      ? (await this.entitlementService.getUserEntitlement(user.sub)).limits.attemptHistoryWindowDays
      : null;

    let effectiveFromDate = params.fromDate;
    let cutoffIso: string | null = null;

    if (historyWindowDays !== null) {
      cutoffIso = new Date(Date.now() - historyWindowDays * MS_PER_DAY).toISOString();
      if (!effectiveFromDate || Date.parse(effectiveFromDate) < Date.parse(cutoffIso)) {
        effectiveFromDate = cutoffIso;
      }
    }

    const [rows, hasOlderHistory] = await Promise.all([
      this.attemptQueryService.listMyAttempts(user, {
        limit: params.limit,
        cursor,
        status: params.status,
        quizId: params.quizId,
        categoryId: params.categoryId,
        fromDate: effectiveFromDate,
        toDate: params.toDate,
        sortBy,
      }),
      cutoffIso
        ? this.attemptQueryService.hasAttemptsBefore(user.sub, cutoffIso)
        : Promise.resolve(false),
    ]);

    const hasNextPage = rows.length > params.limit;
    const items = hasNextPage ? rows.slice(0, params.limit) : rows;
    const lastItem = items.at(-1);

    return {
      items: this.attemptResponseMapper.toAttemptResponses(items),
      pagination: {
        limit: params.limit,
        hasNextPage,
        nextCursor:
          hasNextPage && lastItem
            ? AttemptCursorMapper.serialize({
                sortBy,
                sortValue:
                  sortBy === 'completedAt'
                    ? lastItem.sortCompletedAt
                    : sortBy === 'score'
                      ? lastItem.sortScore !== null
                        ? Number(lastItem.sortScore)
                        : null
                      : lastItem.sortCreatedAt,
                attemptId: lastItem.attemptId,
              })
            : null,
      },
      historyWindowDays,
      hasOlderHistory,
    };
  }

  async completeAttempt(attemptId: string, user: JwtPayload): Promise<CompleteAttemptResponseDto> {
    const { completed } = await this.attemptCommandService.completeAttempt(attemptId, user);

    return {
      attemptId: completed.attemptId,
      quizId: completed.quizId,
      status: completed.status as AttemptStatusEnum,
      scorePercent:
        completed.scorePercent !== null
          ? Number(parseFloat(completed.scorePercent).toFixed(2))
          : null,
      correctCount: completed.correctCount,
      timeTakenMs: completed.timeTakenMs,
      xpEarned: completed.xpEarned,
      finishedAt: completed.finishedAt ?? new Date().toISOString(),
    };
  }

  /**
   * System-initiated attempt completion (e.g., multiplayer instance timeout or
   * player disconnect). Keeps `AttemptCommandService` private to `AttemptModule`
   * without forcing callers to fabricate a `JwtPayload`.
   */
  async completeAttemptForSystem(
    attemptId: string,
    userId: string,
  ): Promise<CompleteAttemptResponseDto> {
    return this.completeAttempt(attemptId, { sub: userId, role: 'user' });
  }

  async getAttemptAnswers(attemptId: string, user: JwtPayload): Promise<AttemptAnswersResponseDto> {
    const { attempt, answers } = await this.attemptQueryService.getAttemptAnswers(attemptId, user);

    return this.attemptResponseMapper.toAttemptAnswersResponse(attempt.attemptId, answers);
  }

  async getAttemptReview(attemptId: string, user: JwtPayload): Promise<AttemptReviewResponseDto> {
    const { attempt, answers, questionRows } = await this.attemptQueryService.getAttemptReview(
      attemptId,
      user,
    );

    return this.attemptResponseMapper.toAttemptReviewResponse(attempt, answers, questionRows);
  }

  async getMyAttemptStats(user: JwtPayload): Promise<UserAttemptStatsResponseDto> {
    const historyWindowDays = this.entitlementService
      ? (await this.entitlementService.getUserEntitlement(user.sub)).limits.attemptHistoryWindowDays
      : null;

    const cutoffIso =
      historyWindowDays !== null
        ? new Date(Date.now() - historyWindowDays * MS_PER_DAY).toISOString()
        : null;

    const [stats, hasOlderHistory] = await Promise.all([
      this.attemptQueryService.getUserAttemptStats(
        user.sub,
        cutoffIso ? { fromDate: cutoffIso } : undefined,
      ),
      cutoffIso
        ? this.attemptQueryService.hasAttemptsBefore(user.sub, cutoffIso)
        : Promise.resolve(false),
    ]);

    return {
      ...this.attemptResponseMapper.toUserAttemptStatsResponse(stats),
      historyWindowDays,
      hasOlderHistory,
    };
  }

  async getMissedQuestionsForPractice(
    attemptId: string,
    user: JwtPayload,
  ): Promise<PracticeMissedQuestionsResponseDto> {
    await this.assertCanPracticeMissedQuestions(user.sub);

    const { attempt, answers, questionRows } = await this.attemptQueryService.getAttemptReview(
      attemptId,
      user,
    );
    const review = this.attemptResponseMapper.toAttemptReviewResponse(
      attempt,
      answers,
      questionRows,
    );
    const missedQuestions = review.questions.filter((q) => q.isCorrect !== true);

    return {
      attemptId: review.attemptId,
      quizId: review.quizId,
      quizTitle: review.quizTitle,
      totalQuestions: review.totalQuestions,
      totalMissedCount: missedQuestions.length,
      awardXp: 0,
      questions: missedQuestions.map((q) => ({
        questionId: q.questionId,
        position: q.position,
        questionText: q.questionText,
        imageUrl: q.imageUrl,
        previousSelectedOptionId: q.selectedOptionId,
        options: q.answerOptions.map((o) => ({
          optionId: o.optionId,
          position: o.position,
          value: o.value,
        })),
      })),
    };
  }

  async checkMissedQuestionAnswer(
    attemptId: string,
    dto: CheckMissedQuestionDto,
    user: JwtPayload,
  ): Promise<CheckMissedQuestionResponseDto> {
    await this.assertCanPracticeMissedQuestions(user.sub);

    const { attempt, answers, questionRows } = await this.attemptQueryService.getAttemptReview(
      attemptId,
      user,
    );
    const review = this.attemptResponseMapper.toAttemptReviewResponse(
      attempt,
      answers,
      questionRows,
    );
    const question = review.questions.find(
      (q) => q.questionId === dto.questionId && q.isCorrect !== true,
    );

    if (!question) {
      throw new AttemptValidationError(
        'Question is not part of the missed questions for this attempt',
      );
    }

    const selectedOption = question.answerOptions.find((o) => o.optionId === dto.selectedOptionId);
    if (!selectedOption) {
      throw new AttemptValidationError('Selected option does not belong to this question');
    }

    const correctOption = question.answerOptions.find((o) => o.isCorrect) ?? null;

    return {
      attemptId: review.attemptId,
      questionId: question.questionId,
      selectedOptionId: dto.selectedOptionId,
      isCorrect: selectedOption.isCorrect,
      correctOptionId: correctOption?.optionId ?? null,
      questionExplanation: question.explanation,
      optionExplanations: question.answerOptions.map((o) => ({
        optionId: o.optionId,
        isCorrect: o.isCorrect,
        explanation: o.explanation,
      })),
    };
  }

  private async assertCanPracticeMissedQuestions(userId: string): Promise<void> {
    if (!this.entitlementService) {
      return;
    }
    const { limits } = await this.entitlementService.getUserEntitlement(userId);
    if (!limits.canPracticeMissedQuestions) {
      throw new VipRequiredPracticeMissedError();
    }
  }

  async withdrawAnswer(
    attemptId: string,
    questionId: string,
    user: JwtPayload,
  ): Promise<{ questionId: string; withdrawnAt: string }> {
    await this.attemptCommandService.withdrawAnswer(attemptId, questionId, user);
    return { questionId, withdrawnAt: new Date().toISOString() };
  }
}
