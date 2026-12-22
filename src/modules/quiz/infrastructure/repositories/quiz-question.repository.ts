import { Inject, Injectable } from '@nestjs/common';

import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { quizAnswerOptions, quizQuestions } from '@/core/database/schema';

import { isPostgresUniqueViolation, resolvePgError } from '@/common/utils/db-error.util';

import {
  QuizAnswerOptionPositionConflictError,
  QuizMultipleCorrectOptionsError,
  QuizOperationFailedError,
  QuizQuestionPositionConflictError,
  QuizVersionImmutableError,
} from '@/modules/quiz/domain/errors';
import {
  QUIZ_QUESTION_CORRECT_OPTION_MESSAGE,
  QUIZ_QUESTION_OPTION_POSITION_CONFLICT_MESSAGE,
  QUIZ_QUESTION_POSITION_CONFLICT_MESSAGE,
} from '@/modules/quiz/quiz.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type { QuizQuestionJoinRow, QuizQuestionRepositoryPort } from '@/modules/quiz/domain/ports';

const QUIZ_QUESTION_JOIN_PROJECTION = {
  questionId: quizQuestions.questionId,
  quizVersionId: quizQuestions.quizVersionId,
  position: quizQuestions.position,
  questionText: quizQuestions.questionText,
  explanation: quizQuestions.explanation,
  imageUrl: quizQuestions.imageUrl,
  createdAt: quizQuestions.createdAt,
  updatedAt: quizQuestions.updatedAt,
  optionId: quizAnswerOptions.optionId,
  optionPosition: quizAnswerOptions.position,
  optionValue: quizAnswerOptions.value,
  optionIsCorrect: quizAnswerOptions.isCorrect,
  optionExplanation: quizAnswerOptions.explanation,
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
      .where(
        and(
          eq(quizQuestions.quizVersionId, quizVersionId),
          inArray(quizQuestions.position, [position, position + 1]),
        ),
      )
      .orderBy(asc(quizQuestions.position), asc(quizAnswerOptions.position));

    if (rows.length === 0) {
      return null;
    }

    const exactRows = rows.filter((r) => r.position === position);
    const questionRows =
      exactRows.length > 0 ? exactRows : rows.filter((r) => r.position === position + 1);

    if (questionRows.length === 0) {
      return null;
    }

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
    explanation?: string | null;
    imageUrl: string | null;
    createdAt: string;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      explanation?: string | null;
      createdAt: string;
    }[];
  }): Promise<{ questionId: string }> {
    try {
      const result = await this.db.transaction(async (tx) => {
        const lockedVersion = await tx.execute(sql`
          SELECT status
          FROM quiz_versions
          WHERE quiz_version_id = ${params.quizVersionId}::uuid
          FOR UPDATE
        `);
        if ((lockedVersion.rows[0] as { status?: string } | undefined)?.status !== 'draft') {
          throw new QuizVersionImmutableError(
            'Questions can only be modified on draft quiz versions',
          );
        }

        const [createdQuestion] = await tx
          .insert(quizQuestions)
          .values({
            quizVersionId: params.quizVersionId,
            position: params.position,
            questionText: params.questionText,
            explanation: params.explanation ?? null,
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
            explanation: option.explanation ?? null,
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
      explanation?: string | null;
      imageUrl: string | null;
      createdAt: string;
      updatedAt: string;
      answerOptions: {
        position: number;
        value: string;
        isCorrect: boolean;
        explanation?: string | null;
        createdAt: string;
      }[];
    }[],
  ): Promise<{ questionIds: string[] }> {
    try {
      const questionIds = await this.db.transaction(async (tx) => {
        if (params.length > 0) {
          const lockedVersion = await tx.execute(sql`
            SELECT status
            FROM quiz_versions
            WHERE quiz_version_id = ${params[0].quizVersionId}::uuid
            FOR UPDATE
          `);
          if ((lockedVersion.rows[0] as { status?: string } | undefined)?.status !== 'draft') {
            throw new QuizVersionImmutableError(
              'Questions can only be modified on draft quiz versions',
            );
          }
        }

        const allQuestions = params.map((q) => ({
          quizVersionId: q.quizVersionId,
          position: q.position,
          questionText: q.questionText,
          explanation: q.explanation ?? null,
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
            explanation: o.explanation ?? null,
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
      .select({ count: sql<number>`count(${quizQuestions.questionId})::int` })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizVersionId, quizVersionId));

    return Number(row?.count ?? 0);
  }

  async updateQuestionWithOptions(params: {
    questionId: string;
    questionText: string;
    explanation?: string | null;
    imageUrl: string | null;
    updatedAt: string;
    answerOptions: {
      position: number;
      value: string;
      isCorrect: boolean;
      explanation?: string | null;
      createdAt: string;
    }[];
  }): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const lockedVersion = await tx.execute(sql`
          SELECT qv.status
          FROM quiz_questions qq
          INNER JOIN quiz_versions qv ON qv.quiz_version_id = qq.quiz_version_id
          WHERE qq.question_id = ${params.questionId}::uuid
          FOR UPDATE OF qv
        `);

        if (lockedVersion.rows.length === 0) {
          return false;
        }

        if ((lockedVersion.rows[0] as { status?: string }).status !== 'draft') {
          throw new QuizVersionImmutableError(
            'Questions can only be modified on draft quiz versions',
          );
        }

        const [updated] = await tx
          .update(quizQuestions)
          .set({
            questionText: params.questionText,
            explanation: params.explanation ?? null,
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
            explanation: option.explanation ?? null,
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
      const lockedVersion = await tx.execute(sql`
        SELECT status
        FROM quiz_versions
        WHERE quiz_version_id = ${params.quizVersionId}::uuid
        FOR UPDATE
      `);
      if (lockedVersion.rows.length === 0) {
        return false;
      }
      if ((lockedVersion.rows[0] as { status?: string }).status !== 'draft') {
        throw new QuizVersionImmutableError(
          'Questions can only be modified on draft quiz versions',
        );
      }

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

      // Set-based two-pass reindex via temporary offset avoids transient unique-key collisions
      // on `(position, quiz_version_id)` while replacing 2*(N-1) sequential UPDATEs with 2 SQL statements.
      await tx.execute(sql`
        WITH ranked AS (
          SELECT
            question_id,
            ROW_NUMBER() OVER (ORDER BY position ASC) AS rn,
            COUNT(*) OVER () AS total_count
          FROM quiz_questions
          WHERE quiz_version_id = ${params.quizVersionId}::uuid
        )
        UPDATE quiz_questions qq
        SET position = (ranked.total_count + 1000 + ranked.rn)::int
        FROM ranked
        WHERE qq.question_id = ranked.question_id
      `);

      await tx.execute(sql`
        WITH ranked AS (
          SELECT
            question_id,
            ROW_NUMBER() OVER (ORDER BY position ASC) AS rn
          FROM quiz_questions
          WHERE quiz_version_id = ${params.quizVersionId}::uuid
        )
        UPDATE quiz_questions qq
        SET position = ranked.rn::int,
            updated_at = ${params.nowIso}::timestamptz
        FROM ranked
        WHERE qq.question_id = ranked.question_id
      `);

      return true;
    });
  }

  private mapInsertError(error: unknown): never {
    if (error instanceof QuizVersionImmutableError) {
      throw error;
    }

    if (isPostgresUniqueViolation(error)) {
      const { constraint } = resolvePgError(error);

      if (constraint === 'uq_quiz_questions_version_position') {
        throw new QuizQuestionPositionConflictError(QUIZ_QUESTION_POSITION_CONFLICT_MESSAGE);
      }

      if (constraint === 'uq_quiz_answer_options_question_position') {
        throw new QuizAnswerOptionPositionConflictError(
          QUIZ_QUESTION_OPTION_POSITION_CONFLICT_MESSAGE,
        );
      }

      if (constraint === 'uq_quiz_answer_options_one_correct') {
        throw new QuizMultipleCorrectOptionsError(QUIZ_QUESTION_CORRECT_OPTION_MESSAGE);
      }
    }

    throw new QuizOperationFailedError('Quiz question operation failed');
  }
}
