import { Inject, Injectable } from '@nestjs/common';

import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { quizAnswerOptions, quizQuestions, quizzes, quizVersions } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';
import {
  isPostgresForeignKeyViolation,
  isPostgresUniqueViolation,
} from '@/common/utils/db-error.util';

import {
  QuizConflictError,
  QuizInsufficientQuestionsError,
  QuizOperationFailedError,
  QuizVersionImmutableError,
} from '@/modules/quiz/domain/errors';
import {
  MIN_QUESTIONS_TO_PUBLISH,
  QUIZ_INSUFFICIENT_QUESTIONS_MESSAGE,
  QUIZ_VERSION_CONFLICT_MESSAGE,
} from '@/modules/quiz/quiz.constants';

import { QUIZ_COLUMNS, QUIZ_VERSION_COLUMNS } from './quiz.repository.columns';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  QuizVersionDetailRow,
  QuizVersionRepositoryPort,
  QuizVersionRow,
} from '@/modules/quiz/domain/ports';
import type { UpdateQuizVersionCommand } from '@/modules/quiz/domain/types';
import type { QuizDifficulty } from '@/modules/quiz/types/quiz.types';

const QUIZ_VERSION_PROJECTION = {
  quizVersionId: quizVersions.quizVersionId,
  quizId: quizVersions.quizId,
  versionNumber: quizVersions.versionNumber,
  status: quizVersions.status,
  difficulty: quizVersions.difficulty,
  durationMs: quizVersions.durationMs,
  passingScorePercent: quizVersions.passingScorePercent,
  rewardXp: quizVersions.rewardXp,
  createdByUserId: quizVersions.createdByUserId,
  createdAt: quizVersions.createdAt,
  publishedAt: quizVersions.publishedAt,
  archivedAt: quizVersions.archivedAt,
  updatedAt: quizVersions.updatedAt,
};

const QUIZ_VERSION_DETAIL_PROJECTION = {
  quizVersionId: QUIZ_VERSION_COLUMNS.quizVersionId,
  quizId: QUIZ_VERSION_COLUMNS.quizId,
  versionNumber: QUIZ_VERSION_COLUMNS.versionNumber,
  status: QUIZ_VERSION_COLUMNS.status,
  difficulty: QUIZ_VERSION_COLUMNS.difficulty,
  durationMs: QUIZ_VERSION_COLUMNS.durationMs,
  passingScorePercent: QUIZ_VERSION_COLUMNS.passingScorePercent,
  rewardXp: QUIZ_VERSION_COLUMNS.rewardXp,
  createdByUserId: QUIZ_VERSION_COLUMNS.createdByUserId,
  createdAt: QUIZ_VERSION_COLUMNS.createdAt,
  publishedAt: QUIZ_VERSION_COLUMNS.publishedAt,
  archivedAt: QUIZ_VERSION_COLUMNS.archivedAt,
  updatedAt: QUIZ_VERSION_COLUMNS.updatedAt,
  title: quizzes.title,
  description: quizzes.description,
  quizCreatorId: QUIZ_COLUMNS.creatorId,
  quizIsVerified: QUIZ_COLUMNS.isVerified,
  quizIsHidden: QUIZ_COLUMNS.isHidden,
};

@Injectable()
export class QuizVersionRepository implements QuizVersionRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getQuizVersionDetailById(quizVersionId: string): Promise<QuizVersionDetailRow | null> {
    const [row] = await this.db
      .select(QUIZ_VERSION_DETAIL_PROJECTION)
      .from(quizVersions)
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .where(
        and(
          eq(QUIZ_VERSION_COLUMNS.quizVersionId, quizVersionId),
          notDeleted(QUIZ_COLUMNS.deletedAt),
        ),
      )
      .limit(1);

    return (row as QuizVersionDetailRow | undefined) ?? null;
  }

  async getQuizVersionDetailByQuizId(params: {
    quizId: string;
    quizVersionId: string;
  }): Promise<QuizVersionDetailRow | null> {
    const [row] = await this.db
      .select(QUIZ_VERSION_DETAIL_PROJECTION)
      .from(quizVersions)
      .innerJoin(quizzes, eq(QUIZ_VERSION_COLUMNS.quizId, QUIZ_COLUMNS.quizId))
      .where(
        and(
          eq(QUIZ_VERSION_COLUMNS.quizVersionId, params.quizVersionId),
          eq(QUIZ_VERSION_COLUMNS.quizId, params.quizId),
          notDeleted(QUIZ_COLUMNS.deletedAt),
        ),
      )
      .limit(1);

    return (row as QuizVersionDetailRow | undefined) ?? null;
  }

  async getQuizVersionById(quizVersionId: string): Promise<QuizVersionRow | null> {
    const [row] = await this.db
      .select(QUIZ_VERSION_PROJECTION)
      .from(quizVersions)
      .where(eq(quizVersions.quizVersionId, quizVersionId))
      .limit(1);

    return row ?? null;
  }

  async listQuizVersions(params: {
    quizId: string;
    limit: number;
    cursor?: { createdAt: string; quizVersionId: string } | null;
  }): Promise<QuizVersionRow[]> {
    const cursorCondition = params.cursor
      ? or(
          sql`${quizVersions.createdAt} < ${params.cursor.createdAt}`,
          and(
            eq(quizVersions.createdAt, params.cursor.createdAt),
            sql`${quizVersions.quizVersionId} < ${params.cursor.quizVersionId}`,
          ),
        )
      : undefined;

    const rows = await this.db
      .select(QUIZ_VERSION_PROJECTION)
      .from(quizVersions)
      .where(
        cursorCondition
          ? and(eq(quizVersions.quizId, params.quizId), cursorCondition)
          : eq(quizVersions.quizId, params.quizId),
      )
      .orderBy(desc(quizVersions.createdAt), desc(quizVersions.quizVersionId))
      .limit(params.limit + 1);

    return rows;
  }

  async createQuizVersion(params: {
    quizId: string;
    versionNumber: number;
    difficulty: QuizDifficulty;
    durationMs: number;
    passingScorePercent: number;
    rewardXp: number;
    createdByUserId: string;
    nowIso: string;
  }): Promise<QuizVersionRow> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`
          SELECT quiz_id
          FROM quizzes
          WHERE quiz_id = ${params.quizId}::uuid
          FOR UPDATE
        `);

        const [maxRow] = await tx
          .select({
            maxVersionNumber: sql<number>`coalesce(max(${quizVersions.versionNumber}), 0)::int`,
          })
          .from(quizVersions)
          .where(eq(quizVersions.quizId, params.quizId));

        const nextVersionNumber = Math.max(
          params.versionNumber,
          Number(maxRow?.maxVersionNumber ?? 0) + 1,
        );

        const [createdVersion] = await tx
          .insert(quizVersions)
          .values({
            quizId: params.quizId,
            versionNumber: nextVersionNumber,
            status: 'draft',
            difficulty: params.difficulty,
            durationMs: params.durationMs,
            passingScorePercent: params.passingScorePercent,
            rewardXp: params.rewardXp,
            createdByUserId: params.createdByUserId,
            createdAt: params.nowIso,
            updatedAt: params.nowIso,
          })
          .returning(QUIZ_VERSION_PROJECTION);

        return createdVersion;
      });
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  async createDraftFromSourceVersion(params: {
    sourceVersion: QuizVersionDetailRow;
    userId: string;
    command?: UpdateQuizVersionCommand;
    nowIso: string;
  }): Promise<QuizVersionRow> {
    try {
      return await this.db.transaction(async (tx) => {
        await tx.execute(sql`
          SELECT quiz_id
          FROM quizzes
          WHERE quiz_id = ${params.sourceVersion.quizId}::uuid
          FOR UPDATE
        `);

        const [maxRow] = await tx
          .select({
            maxVersionNumber: sql<number>`coalesce(max(${quizVersions.versionNumber}), 0)::int`,
          })
          .from(quizVersions)
          .where(eq(quizVersions.quizId, params.sourceVersion.quizId));

        const nextVersionNumber = Number(maxRow?.maxVersionNumber ?? 0) + 1;

        const [createdVersion] = await tx
          .insert(quizVersions)
          .values({
            quizId: params.sourceVersion.quizId,
            versionNumber: nextVersionNumber,
            status: 'draft',
            difficulty: params.command?.difficulty ?? params.sourceVersion.difficulty,
            durationMs: params.command?.durationMs ?? params.sourceVersion.durationMs,
            passingScorePercent:
              params.command?.passingScorePercent ?? params.sourceVersion.passingScorePercent,
            rewardXp: params.command?.rewardXp ?? params.sourceVersion.rewardXp,
            createdByUserId: params.userId,
            createdAt: params.nowIso,
            updatedAt: params.nowIso,
          })
          .returning(QUIZ_VERSION_PROJECTION);

        // Deep-copy all questions and their answer options from the source version.
        const sourceQuestions = await tx
          .select()
          .from(quizQuestions)
          .where(eq(quizQuestions.quizVersionId, params.sourceVersion.quizVersionId))
          .orderBy(asc(quizQuestions.position));

        if (sourceQuestions.length > 0) {
          const insertedQuestions = await tx
            .insert(quizQuestions)
            .values(
              sourceQuestions.map((q) => ({
                quizVersionId: createdVersion.quizVersionId,
                position: q.position,
                questionText: q.questionText,
                explanation: q.explanation,
                imageUrl: q.imageUrl,
                imagePublicId: q.imagePublicId,
                createdAt: params.nowIso,
                updatedAt: params.nowIso,
              })),
            )
            .returning({
              questionId: quizQuestions.questionId,
              position: quizQuestions.position,
            });

          const newQuestionIdByPosition = new Map<number, string>(
            insertedQuestions.map((q) => [q.position, q.questionId]),
          );
          const sourceQuestionPositionById = new Map<string, number>(
            sourceQuestions.map((q) => [q.questionId, q.position]),
          );

          const sourceOptions = await tx
            .select()
            .from(quizAnswerOptions)
            .where(
              inArray(
                quizAnswerOptions.questionId,
                sourceQuestions.map((q) => q.questionId),
              ),
            )
            .orderBy(asc(quizAnswerOptions.position));

          const clonedOptions = sourceOptions
            .map((opt) => {
              const pos = sourceQuestionPositionById.get(opt.questionId);
              const newQuestionId =
                pos !== undefined ? newQuestionIdByPosition.get(pos) : undefined;
              if (!newQuestionId) {
                return null;
              }
              return {
                questionId: newQuestionId,
                position: opt.position,
                value: opt.value,
                isCorrect: opt.isCorrect,
                explanation: opt.explanation,
                createdAt: params.nowIso,
              };
            })
            .filter((opt): opt is NonNullable<typeof opt> => opt !== null);

          if (clonedOptions.length > 0) {
            await tx.insert(quizAnswerOptions).values(clonedOptions);
          }
        }

        return createdVersion;
      });
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  async getNextVersionNumber(quizId: string): Promise<number> {
    const [maxRow] = await this.db
      .select({
        maxVersionNumber: sql<number>`coalesce(max(${quizVersions.versionNumber}), 0)::int`,
      })
      .from(quizVersions)
      .where(eq(quizVersions.quizId, quizId));

    return Number(maxRow?.maxVersionNumber ?? 0) + 1;
  }

  async updateQuizVersion(params: {
    quizVersionId: string;
    patch: {
      difficulty: QuizDifficulty;
      durationMs: number;
      passingScorePercent: number;
      rewardXp: number;
      updatedAt: string;
    };
  }): Promise<void> {
    const updated = await this.db
      .update(quizVersions)
      .set(params.patch)
      .where(
        and(eq(quizVersions.quizVersionId, params.quizVersionId), eq(quizVersions.status, 'draft')),
      )
      .returning({ quizVersionId: quizVersions.quizVersionId });

    if (updated.length === 0) {
      throw new QuizVersionImmutableError('Only draft quiz versions can be updated');
    }
  }

  async publishQuizVersionAndSetQuiz(params: {
    quizId: string;
    quizVersionId: string;
    nowIso: string;
    minQuestions?: number;
  }): Promise<QuizVersionRow | null> {
    const requiredQuestions = params.minQuestions ?? MIN_QUESTIONS_TO_PUBLISH;

    try {
      return await this.db.transaction(async (tx) => {
        // Always lock parent `quizzes` row BEFORE child `quiz_versions` row
        // to maintain consistent lock ordering and prevent deadlocks.
        const lockedQuiz = await tx.execute(sql`
          SELECT quiz_id
          FROM quizzes
          WHERE quiz_id = ${params.quizId}::uuid
            AND deleted_at IS NULL
          FOR UPDATE
        `);

        if (lockedQuiz.rows.length === 0) {
          return null;
        }

        const locked = await tx.execute(sql`
          SELECT quiz_version_id, status
          FROM quiz_versions
          WHERE quiz_version_id = ${params.quizVersionId}::uuid
            AND quiz_id = ${params.quizId}::uuid
          FOR UPDATE
        `);

        if (locked.rows.length === 0) {
          return null;
        }

        const currentStatus = (locked.rows[0] as { status?: string }).status;
        if (currentStatus !== 'draft') {
          return null;
        }

        // Verify minimum question count atomically under lock (prevents TOCTOU
        // with concurrent question deletion).
        const [countRow] = await tx
          .select({ count: sql<number>`count(${quizQuestions.questionId})::int` })
          .from(quizQuestions)
          .where(eq(quizQuestions.quizVersionId, params.quizVersionId));

        if (Number(countRow?.count ?? 0) < requiredQuestions) {
          throw new QuizInsufficientQuestionsError(QUIZ_INSUFFICIENT_QUESTIONS_MESSAGE);
        }

        await tx
          .update(quizVersions)
          .set({
            status: 'archived',
            archivedAt: params.nowIso,
            updatedAt: params.nowIso,
          })
          .where(
            and(
              eq(quizVersions.quizId, params.quizId),
              eq(quizVersions.status, 'published'),
              sql`${quizVersions.quizVersionId} <> ${params.quizVersionId}`,
            ),
          );

        const [publishedVersion] = await tx
          .update(quizVersions)
          .set({
            status: 'published',
            publishedAt: params.nowIso,
            archivedAt: null,
            updatedAt: params.nowIso,
          })
          .where(
            and(
              eq(quizVersions.quizVersionId, params.quizVersionId),
              eq(quizVersions.status, 'draft'),
            ),
          )
          .returning(QUIZ_VERSION_PROJECTION);

        if (!publishedVersion) {
          return null;
        }

        await tx
          .update(quizzes)
          .set({
            publishedVersionId: params.quizVersionId,
            updatedAt: params.nowIso,
          })
          .where(eq(QUIZ_COLUMNS.quizId, params.quizId));

        return publishedVersion;
      });
    } catch (error) {
      this.mapInsertError(error);
    }
  }

  private mapInsertError(error: unknown): never {
    if (
      error instanceof QuizInsufficientQuestionsError ||
      error instanceof QuizVersionImmutableError
    ) {
      throw error;
    }

    if (isPostgresUniqueViolation(error)) {
      throw new QuizConflictError(QUIZ_VERSION_CONFLICT_MESSAGE);
    }

    if (isPostgresForeignKeyViolation(error)) {
      throw new QuizConflictError('Quiz not found');
    }

    throw new QuizOperationFailedError('Quiz version operation failed');
  }

  async deleteDraftQuizVersion(params: {
    quizId: string;
    quizVersionId: string;
  }): Promise<boolean> {
    const deleted = await this.db
      .delete(quizVersions)
      .where(
        and(
          eq(quizVersions.quizId, params.quizId),
          eq(quizVersions.quizVersionId, params.quizVersionId),
          eq(quizVersions.status, 'draft'),
        ),
      )
      .returning({ quizVersionId: quizVersions.quizVersionId });

    return deleted.length > 0;
  }
}
