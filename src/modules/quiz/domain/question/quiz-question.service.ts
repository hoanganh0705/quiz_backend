import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { normalizeNullableText } from '@/common/utils/text.util';

import { QUIZ_QUESTION_CORRECT_OPTION_MESSAGE } from '../../quiz.constants';
import {
  QuizAnswerOptionPositionConflictError,
  QuizConflictError,
  QuizMultipleCorrectOptionsError,
  QuizNotFoundError,
  QuizQuestionPositionConflictError,
  QuizValidationError,
  QuizVersionImmutableError,
} from '../errors';
import { QuizVersionPolicy } from '../policies/quiz-version.policy';
import { QuizPolicy } from '../policies/quiz.policy';
import { QUIZ_QUESTION_REPOSITORY_PORT, QUIZ_VERSION_REPOSITORY_PORT } from '../ports';

import type { JwtPayload } from '@/common/guards/jwt.guard';
import type {
  QuizQuestionJoinRow,
  QuizQuestionRepositoryPort,
  QuizVersionRepositoryPort,
} from '../ports';
import type {
  CreateQuizQuestionCommand,
  CreateQuizQuestionsCommand,
  UpdateQuizQuestionCommand,
} from '../types/quiz-question.commands';

@Injectable()
export class QuizQuestionService {
  constructor(
    @Inject(QUIZ_QUESTION_REPOSITORY_PORT)
    private readonly quizQuestionRepository: QuizQuestionRepositoryPort,
    @Inject(QUIZ_VERSION_REPOSITORY_PORT)
    private readonly quizVersionRepository: QuizVersionRepositoryPort,
    @InjectPinoLogger(QuizQuestionService.name) private readonly logger: PinoLogger,
  ) {}

  private assertValidAnswerOptions(options: { position: number; isCorrect: boolean }[]): void {
    const positions = new Set<number>();
    let correctCount = 0;

    for (const option of options) {
      if (positions.has(option.position)) {
        throw new QuizValidationError(
          'Duplicate answer option positions are not allowed',
          'QUIZ_QUESTION_OPTION_DUPLICATE_POSITION',
        );
      }

      positions.add(option.position);

      if (option.isCorrect) {
        correctCount += 1;
      }
    }

    if (correctCount !== 1) {
      throw new QuizValidationError(
        QUIZ_QUESTION_CORRECT_OPTION_MESSAGE,
        'QUIZ_QUESTION_OPTION_INCORRECT_COUNT',
      );
    }
  }

  private assertUniqueQuestionPositions(questions: { position: number }[]): void {
    const positions = new Set<number>();

    for (const question of questions) {
      if (positions.has(question.position)) {
        throw new QuizValidationError(
          'Duplicate question positions are not allowed',
          'QUIZ_QUESTION_DUPLICATE_POSITION',
        );
      }

      positions.add(question.position);
    }
  }

  private async assertCanCreateQuestions(
    quizId: string,
    quizVersionId: string,
    user: JwtPayload,
  ): Promise<void> {
    const version = await this.quizVersionRepository.getQuizVersionDetailById(quizVersionId);

    if (!version) {
      throw new QuizNotFoundError('Quiz version not found');
    }

    if (version.quizId !== quizId) {
      throw new QuizValidationError('Invalid quiz version', 'QUIZ_INVALID_QUIZ_VERSION');
    }

    const isOwner = QuizPolicy.isOwner(version.quizCreatorId, user);

    QuizVersionPolicy.assertCanAddQuestions(version.status, isOwner, user);
  }

  async getQuestionsByVersionId(quizVersionId: string): Promise<QuizQuestionJoinRow[]> {
    return this.quizQuestionRepository.getQuestionsByVersionId(quizVersionId);
  }

  async createQuizQuestion(
    quizId: string,
    quizVersionId: string,
    user: JwtPayload,
    command: CreateQuizQuestionCommand,
  ): Promise<QuizQuestionJoinRow[]> {
    await this.assertCanCreateQuestions(quizId, quizVersionId, user);

    const nowIso = new Date().toISOString();
    const questionText = command.questionText.trim();
    const explanation = normalizeNullableText(command.explanation) ?? null;
    const imageUrl = normalizeNullableText(command.imageUrl) ?? null;

    this.assertValidAnswerOptions(command.answerOptions);

    const questionId = await this.quizQuestionRepository.createQuestionWithOptions({
      quizVersionId,
      position: command.position,
      questionText,
      explanation,
      imageUrl,
      createdAt: nowIso,
      updatedAt: nowIso,
      answerOptions: command.answerOptions.map((option) => ({
        position: option.position,
        value: option.value.trim(),
        isCorrect: option.isCorrect,
        explanation: normalizeNullableText(option.explanation) ?? null,
        createdAt: nowIso,
      })),
    });

    const rows = await this.quizQuestionRepository.getQuestionById(questionId.questionId);

    if (rows.length === 0) {
      this.logger.error({ event: 'quiz_question_created_but_not_found', questionId });
      throw new QuizNotFoundError('Quiz question not found');
    }

    this.logger.info({
      event: 'quiz_question_created',
      questionId,
      quizVersionId,
      userId: user.sub,
    });

    return rows;
  }

  async createQuizQuestions(
    quizId: string,
    quizVersionId: string,
    user: JwtPayload,
    command: CreateQuizQuestionsCommand,
  ): Promise<{
    questions: QuizQuestionJoinRow[];
    rowResults: Array<{
      index: number;
      status: number;
      code: string;
      message: string;
      questionId: string | null;
    }>;
  }> {
    await this.assertCanCreateQuestions(quizId, quizVersionId, user);

    this.assertUniqueQuestionPositions(command.questions);

    const nowIso = new Date().toISOString();
    const createdQuestions: QuizQuestionJoinRow[] = [];
    const rowResults: Array<{
      index: number;
      status: number;
      code: string;
      message: string;
      questionId: string | null;
    }> = [];

    for (let i = 0; i < command.questions.length; i++) {
      const question = command.questions[i];
      try {
        const normalizedAnswerOptions = question.answerOptions.map((option) => ({
          ...option,
          value: option.value.trim(),
        }));
        this.assertValidAnswerOptions(normalizedAnswerOptions);

        const inserted = await this.quizQuestionRepository.createQuestionWithOptions({
          quizVersionId,
          position: question.position,
          questionText: question.questionText.trim(),
          explanation: normalizeNullableText(question.explanation) ?? null,
          imageUrl: normalizeNullableText(question.imageUrl) ?? null,
          createdAt: nowIso,
          updatedAt: nowIso,
          answerOptions: normalizedAnswerOptions.map((option) => ({
            position: option.position,
            value: option.value.trim(),
            isCorrect: option.isCorrect,
            explanation: normalizeNullableText(option.explanation) ?? null,
            createdAt: nowIso,
          })),
        });

        const rows = await this.quizQuestionRepository.getQuestionById(inserted.questionId);
        if (rows.length === 0) {
          throw new QuizNotFoundError('Quiz question not found after insert');
        }
        createdQuestions.push(...rows);
        rowResults.push({
          index: i,
          status: 201,
          code: '',
          message: '',
          questionId: rows[0].questionId,
        });
      } catch (err) {
        let code = 'GLOBAL_UNKNOWN';
        const message = err instanceof Error ? err.message : 'Unknown error';
        let status = 422;
        if (err instanceof QuizValidationError) {
          code = err.code;
          status = 422;
        } else if (err instanceof QuizMultipleCorrectOptionsError) {
          code = err.code;
          status = 400;
        } else if (err instanceof QuizVersionImmutableError) {
          code = err.code;
          status = 400;
        } else if (
          err instanceof QuizQuestionPositionConflictError ||
          err instanceof QuizAnswerOptionPositionConflictError ||
          err instanceof QuizConflictError
        ) {
          code = err.code;
          status = 409;
        } else if (err instanceof QuizNotFoundError) {
          code = err.code;
          status = 404;
        }
        this.logger.warn({
          event: 'quiz_question_bulk_row_failed',
          index: i,
          code,
          message,
          quizVersionId,
          userId: user.sub,
        });
        rowResults.push({
          index: i,
          status,
          code,
          message,
          questionId: null,
        });
      }
    }

    const succeededCount = rowResults.filter((r) => r.status === 201).length;

    this.logger.info({
      event: 'quiz_questions_batch_created',
      total: command.questions.length,
      succeeded: succeededCount,
      failed: command.questions.length - succeededCount,
      quizVersionId,
      userId: user.sub,
    });

    return { questions: createdQuestions, rowResults };
  }

  async updateQuizQuestion(
    quizId: string,
    quizVersionId: string,
    questionId: string,
    user: JwtPayload,
    command: UpdateQuizQuestionCommand,
  ): Promise<QuizQuestionJoinRow[]> {
    await this.assertCanCreateQuestions(quizId, quizVersionId, user);

    const existingRows = await this.quizQuestionRepository.getQuestionById(questionId);
    if (existingRows.length === 0 || existingRows[0].quizVersionId !== quizVersionId) {
      throw new QuizNotFoundError('Quiz question not found');
    }

    const nowIso = new Date().toISOString();
    const questionText = command.questionText.trim();
    const explanation = normalizeNullableText(command.explanation) ?? null;
    const imageUrl = normalizeNullableText(command.imageUrl) ?? null;
    this.assertValidAnswerOptions(command.answerOptions);

    const updated = await this.quizQuestionRepository.updateQuestionWithOptions({
      questionId,
      questionText,
      explanation,
      imageUrl,
      updatedAt: nowIso,
      answerOptions: command.answerOptions.map((option) => ({
        position: option.position,
        value: option.value.trim(),
        isCorrect: option.isCorrect,
        explanation: normalizeNullableText(option.explanation) ?? null,
        createdAt: nowIso,
      })),
    });

    if (!updated) {
      throw new QuizNotFoundError('Quiz question not found');
    }

    const rows = await this.quizQuestionRepository.getQuestionById(questionId);
    if (rows.length === 0) {
      throw new QuizNotFoundError('Quiz question not found');
    }

    this.logger.info({
      event: 'quiz_question_updated',
      questionId,
      quizVersionId,
      userId: user.sub,
    });

    return rows;
  }

  async deleteQuizQuestion(
    quizId: string,
    quizVersionId: string,
    questionId: string,
    user: JwtPayload,
  ): Promise<void> {
    await this.assertCanCreateQuestions(quizId, quizVersionId, user);

    const nowIso = new Date().toISOString();
    const deleted = await this.quizQuestionRepository.deleteQuestionAndReindex({
      quizVersionId,
      questionId,
      nowIso,
    });

    if (!deleted) {
      throw new QuizNotFoundError('Quiz question not found');
    }

    this.logger.info({
      event: 'quiz_question_deleted',
      questionId,
      quizVersionId,
      userId: user.sub,
    });
  }
}
