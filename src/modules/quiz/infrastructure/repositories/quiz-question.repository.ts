import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import { quizAnswerOptions, quizQuestions } from '@/core/database/schema';
import { isPostgresUniqueViolation } from '@/common/utils/db-error.util';
import {
  QuizQuestionPositionConflictError,
  QuizAnswerOptionPositionConflictError,
  QuizMultipleCorrectOptionsError,
  QuizOperationFailedError,
} from '@/modules/quiz/domain/errors';
import {
  QUIZ_QUESTION_POSITION_CONFLICT_MESSAGE,
  QUIZ_QUESTION_OPTION_POSITION_CONFLICT_MESSAGE,
  QUIZ_QUESTION_CORRECT_OPTION_MESSAGE,
} from '@/modules/quiz/quiz.constants';
import type { QuizQuestionJoinRow, QuizQuestionRepositoryPort } from '@/modules/quiz/domain/ports';

const QUIZ_QUESTION_JOIN_PROJECTION = {
  questionId: quizQuestions.questionId,
  quizVersionId: quizQuestions.quizVersionId,
  position: quizQuestions.position,
  questionText: quizQuestions.questionText,
  imageUrl: quizQuestions.imageUrl,
  createdAt: quizQuestions.createdAt,
  updatedAt: quizQuestions.updatedAt,
  optionId: quizAnswerOptions.optionId,
  optionPosition: quizAnswerOptions.position,
  optionValue: quizAnswerOptions.value,
  optionIsCorrect: quizAnswerOptions.isCorrect,
  optionCreatedAt: quizAnswerOptions.createdAt,
};

@Injectable()
export class QuizQuestionRepository implements QuizQuestionRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getQuestionsByVersionId(quizVersionId: string): Promise<QuizQuestionJoinRow[]> {
    const rows = await this.db
      .select(QUIZ_QUESTION_JOIN_PROJECTION)
      .from(quizQuestions)
      .leftJoin(quizAnswerOptions, eq(quizQuestions.questionId, quizAnswerOptions.questionId))
      .where(eq(quizQuestions.quizVersionId, quizVersionId))
      .orderBy(quizQuestions.position, quizAnswerOptions.position);

    return rows;
  }

  async getQuestionById(questionId: string): Promise<QuizQuestionJoinRow[]> {
    const rows = await this.db
      .select(QUIZ_QUESTION_JOIN_PROJECTION)
      .from(quizQuestions)
      .leftJoin(quizAnswerOptions, eq(quizQuestions.questionId, quizAnswerOptions.questionId))
      .where(eq(quizQuestions.questionId, questionId))
      .orderBy(quizQuestions.position, quizAnswerOptions.position);

    return rows;
  }

  async getQuestionByPosition(
    quizVersionId: string,
    position: number,
  ): Promise<QuizQuestionJoinRow | null> {
    const rows = await this.db
      .select(QUIZ_QUESTION_JOIN_PROJECTION)
      .from(quizQuestions)
      .leftJoin(quizAnswerOptions, eq(quizQuestions.questionId, quizAnswerOptions.questionId))
      .where(eq(quizQuestions.quizVersionId, quizVersionId))
      .orderBy(quizQuestions.position, quizAnswerOptions.position);

    if (rows.length === 0) {
      return null;
    }

    const distinctQuestionIds: string[] = [];
    for (const r of rows) {
      if (!distinctQuestionIds.includes(r.questionId)) {
        distinctQuestionIds.push(r.questionId);
      }
    }

    const targetQuestionId =
      distinctQuestionIds[position] ??
      rows.find((r) => r.position === position || r.position === position + 1)?.questionId;

    if (!targetQuestionId) {
      return null;
    }

    const questionRows = rows.filter((r) => r.questionId === targetQuestionId);
    const correctRow = questionRows.find((r) => r.optionIsCorrect === true);
    return correctRow ?? questionRows[0] ?? null;
  }

  async getQuestionsByIds(questionIds: string[]): Promise<QuizQuestionJoinRow[]> {
    if (questionIds.length === 0) {
      return [];
    }

    const rows = await this.db
      .select(QUIZ_QUESTION_JOIN_PROJECTION)
      .from(quizQuestions)
      .leftJoin(quizAnswerOptions, eq(quizQuestions.questionId, quizAnswerOptions.questionId))
      .where(inArray(quizQuestions.questionId, questionIds))
      .orderBy(quizQuestions.position, quizAnswerOptions.position);

    return rows;
  }

  async createQuestionWithOptions(params: {
    quizVersionId: string;
    position: number;
    questionText: string;
    imageUrl: string | null;
    createdAt: string;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      createdAt: string;
    }[];
  }): Promise<{ questionId: string }> {
    try {
      const result = await this.db.transaction(async (tx) => {
        const [createdQuestion] = await tx
          .insert(quizQuestions)
          .values({
            quizVersionId: params.quizVersionId,
            position: params.position,
            questionText: params.questionText,
            imageUrl: params.imageUrl,
            createdAt: params.createdAt,
            updatedAt: params.updatedAt,
          })
          .returning({
            questionId: quizQuestions.questionId,
          });

        await tx.insert(quizAnswerOptions).values(
          params.answerOptions.map((option) => ({
            questionId: createdQuestion.questionId,
            position: option.position,
            value: option.value,
            isCorrect: option.isCorrect,
            createdAt: option.createdAt,
          })),
        );

        return createdQuestion;
      });

      return { questionId: result.questionId };
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  async createQuestionsWithOptions(
    params: {
      quizVersionId: string;
      position: number;
      questionText: string;
      imageUrl: string | null;
      createdAt: string;
      updatedAt: string;
      answerOptions: {
        position: number;
        value: string;
        isCorrect: boolean;
        createdAt: string;
      }[];
    }[],
  ): Promise<{ questionIds: string[] }> {
    try {
      const questionIds = await this.db.transaction(async (tx) => {
        const allQuestions = params.map((q) => ({
          quizVersionId: q.quizVersionId,
          position: q.position,
          questionText: q.questionText,
          imageUrl: q.imageUrl,
          createdAt: q.createdAt,
          updatedAt: q.updatedAt,
        }));

        const insertedQuestions = await tx
          .insert(quizQuestions)
          .values(allQuestions)
          .returning({ questionId: quizQuestions.questionId });

        const allOptions = insertedQuestions.flatMap((q, i) =>
          params[i].answerOptions.map((o) => ({
            questionId: q.questionId,
            position: o.position,
            value: o.value,
            isCorrect: o.isCorrect,
            createdAt: o.createdAt,
          })),
        );

        if (allOptions.length > 0) {
          await tx.insert(quizAnswerOptions).values(allOptions);
        }

        return insertedQuestions.map((q) => q.questionId);
      });

      return { questionIds };
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  async countQuestionsByVersionId(quizVersionId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(${quizQuestions.questionId})` })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizVersionId, quizVersionId));

    return row?.count ?? 0;
  }

  async updateQuestionWithOptions(params: {
    questionId: string;
    questionText: string;
    imageUrl: string | null;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      createdAt: string;
    }[];
  }): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const [updated] = await tx
          .update(quizQuestions)
          .set({
            questionText: params.questionText,
            imageUrl: params.imageUrl,
            updatedAt: params.updatedAt,
          })
          .where(eq(quizQuestions.questionId, params.questionId))
          .returning({ questionId: quizQuestions.questionId });

        if (!updated) {
          return false;
        }

        await tx
          .delete(quizAnswerOptions)
          .where(eq(quizAnswerOptions.questionId, params.questionId));

        await tx.insert(quizAnswerOptions).values(
          params.answerOptions.map((option) => ({
            questionId: params.questionId,
            position: option.position,
            value: option.value,
            isCorrect: option.isCorrect,
            createdAt: option.createdAt,
          })),
        );

        return true;
      });
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  async deleteQuestionAndReindex(params: {
    quizVersionId: string;
    questionId: string;
    nowIso: string;
  }): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const deleted = await tx
        .delete(quizQuestions)
        .where(
          and(
            eq(quizQuestions.questionId, params.questionId),
            eq(quizQuestions.quizVersionId, params.quizVersionId),
          ),
        )
        .returning({ questionId: quizQuestions.questionId });

      if (deleted.length === 0) {
        return false;
      }

      const remaining = await tx
        .select({ questionId: quizQuestions.questionId })
        .from(quizQuestions)
        .where(eq(quizQuestions.quizVersionId, params.quizVersionId))
        .orderBy(asc(quizQuestions.position));

      if (remaining.length > 0) {
        // Two-pass reindex via temporary positive offset avoids transient unique-key collisions
        // on `(position, quiz_version_id)` and respects `quiz_questions_position_positive`.
        const offset = remaining.length + 1000;
        for (let i = 0; i < remaining.length; i++) {
          await tx
            .update(quizQuestions)
            .set({ position: offset + i + 1 })
            .where(eq(quizQuestions.questionId, remaining[i].questionId));
        }
        for (let i = 0; i < remaining.length; i++) {
          await tx
            .update(quizQuestions)
            .set({ position: i + 1, updatedAt: params.nowIso })
            .where(eq(quizQuestions.questionId, remaining[i].questionId));
        }
      }

      return true;
    });
  }

  private mapInsertError(error: unknown): never {
    if (isPostgresUniqueViolation(error)) {
      const maybePgError = error as { constraint?: string };

      if (maybePgError.constraint === 'uq_quiz_questions_version_position') {
        throw new QuizQuestionPositionConflictError(QUIZ_QUESTION_POSITION_CONFLICT_MESSAGE);
      }

      if (maybePgError.constraint === 'uq_quiz_answer_options_question_position') {
        throw new QuizAnswerOptionPositionConflictError(
          QUIZ_QUESTION_OPTION_POSITION_CONFLICT_MESSAGE,
        );
      }

      if (maybePgError.constraint === 'uq_quiz_answer_options_one_correct') {
        throw new QuizMultipleCorrectOptionsError(QUIZ_QUESTION_CORRECT_OPTION_MESSAGE);
      }
    }

    throw new QuizOperationFailedError('Quiz question operation failed');
  }
}
