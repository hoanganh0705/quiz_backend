import { and, eq } from 'drizzle-orm';
import {
  logger,
  recorder,
  type QuizQuestionSeed,
  type QuizSeed,
  type QuizVersionSeed,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import {
  quizAnswerOptions,
  quizQuestions,
  quizTags,
  quizVersions,
  quizzes,
} from '@/core/database/schema';
import { MIN_QUESTIONS_TO_PUBLISH } from '@/modules/quiz/quiz.constants';
import { QUIZ_SEEDS } from './quiz.fixtures';

export { QUIZ_SEEDS };

async function ensureQuiz(
  tx: SeedTx,
  lookup: SeedLookup,
  ctx: SeedContext,
  quiz: QuizSeed,
): Promise<{
  quizId: string;
  creatorId: string;
  publishedVersionId: string | null;
  inserted: boolean;
}> {
  const creatorId = await lookup.userIdByUsername(quiz.creatorUsername);

  const [existing] = await tx
    .select({ quizId: quizzes.quizId, publishedVersionId: quizzes.publishedVersionId })
    .from(quizzes)
    .where(eq(quizzes.slug, quiz.slug))
    .limit(1);

  if (existing) {
    return {
      quizId: existing.quizId,
      creatorId,
      publishedVersionId: existing.publishedVersionId,
      inserted: false,
    };
  }

  const [created] = await tx
    .insert(quizzes)
    .values({
      creatorId,
      title: quiz.title,
      slug: quiz.slug,
      description: quiz.description,
      isFeatured: quiz.isFeatured,
      isHidden: quiz.isHidden,
      isVerified: false,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    })
    .returning({
      quizId: quizzes.quizId,
      publishedVersionId: quizzes.publishedVersionId,
    });

  return {
    quizId: created.quizId,
    creatorId,
    publishedVersionId: created.publishedVersionId,
    inserted: true,
  };
}

async function ensureTaxonomy(
  tx: SeedTx,
  lookup: SeedLookup,
  ctx: SeedContext,
  quizId: string,
  quiz: QuizSeed,
): Promise<{ categoryId: string | null; categorySlug: string | null; tagIds: string[] }> {
  let categoryId: string | null = null;
  let categorySlug: string | null = null;

  if (quiz.categorySlug) {
    categoryId = await lookup.categoryIdBySlug(quiz.categorySlug);
    if (categoryId) {
      categorySlug = quiz.categorySlug;
      await tx
        .update(quizzes)
        .set({ categoryId, updatedAt: ctx.nowIso })
        .where(eq(quizzes.quizId, quizId));
    } else {
      logger.warn(
        `Quiz taxonomy: category "${quiz.categorySlug}" not found for quiz "${quiz.slug}", skipping`,
      );
    }
  }

  const tagIds: string[] = [];
  for (const tagSlug of quiz.tagSlugs ?? []) {
    const tagId = await lookup.tagIdBySlug(tagSlug);
    if (tagId) {
      tagIds.push(tagId);
      await tx
        .insert(quizTags)
        .values({ quizId, tagId, createdAt: ctx.nowIso })
        .onConflictDoNothing();
    } else {
      logger.warn(`Quiz taxonomy: tag "${tagSlug}" not found for quiz "${quiz.slug}", skipping`);
    }
  }

  return { categoryId, categorySlug, tagIds };
}

async function ensureQuizVersion(
  tx: SeedTx,
  ctx: SeedContext,
  quizId: string,
  creatorId: string,
  version: QuizVersionSeed,
): Promise<{ quizVersionId: string; inserted: boolean }> {
  if (version.status === 'published' && version.questions.length < MIN_QUESTIONS_TO_PUBLISH) {
    throw new Error(
      `Published quiz version v${version.versionNumber} must have at least ${MIN_QUESTIONS_TO_PUBLISH} questions`,
    );
  }

  const [existing] = await tx
    .select({ quizVersionId: quizVersions.quizVersionId })
    .from(quizVersions)
    .where(
      and(eq(quizVersions.quizId, quizId), eq(quizVersions.versionNumber, version.versionNumber)),
    )
    .limit(1);

  if (existing) {
    return { quizVersionId: existing.quizVersionId, inserted: false };
  }

  const [created] = await tx
    .insert(quizVersions)
    .values({
      quizId,
      versionNumber: version.versionNumber,
      status: version.status,
      difficulty: version.difficulty,
      durationMs: version.durationMs,
      passingScorePercent: version.passingScorePercent,
      rewardXp: version.rewardXp,
      createdByUserId: creatorId,
      publishedAt: version.status === 'published' ? ctx.nowIso : null,
      archivedAt: version.status === 'archived' ? ctx.nowIso : null,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    })
    .returning({ quizVersionId: quizVersions.quizVersionId });

  return { quizVersionId: created.quizVersionId, inserted: true };
}

async function ensureQuestions(
  tx: SeedTx,
  ctx: SeedContext,
  quizVersionId: string,
  questions: QuizQuestionSeed[],
): Promise<number> {
  let inserted = 0;
  for (const question of questions) {
    const [q] = await tx
      .insert(quizQuestions)
      .values({
        quizVersionId,
        position: question.position,
        questionText: question.questionText,
        imageUrl: question.imageUrl ?? null,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      })
      .onConflictDoNothing()
      .returning({ questionId: quizQuestions.questionId });

    if (!q) continue;
    inserted += 1;

    await tx
      .insert(quizAnswerOptions)
      .values(
        question.answerOptions.map((opt) => ({
          questionId: q.questionId,
          position: opt.position,
          value: opt.value,
          isCorrect: opt.isCorrect,
          createdAt: ctx.nowIso,
        })),
      )
      .onConflictDoNothing();
  }
  return inserted;
}

export const createQuizDomain = (): SeedDomain => ({
  domain: 'quizzes',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);
    const summaries: SeedSummary[] = [];

    for (const quiz of QUIZ_SEEDS) {
      await logger.group(`Quiz: ${quiz.slug}`, async () => {
        const {
          quizId,
          creatorId: quizCreatorId,
          publishedVersionId: initialPublishedVersionId,
        } = await ensureQuiz(tx, lookup, ctx, quiz);

        const taxonomy = await ensureTaxonomy(tx, lookup, ctx, quizId, quiz);

        let versionsInserted = 0;
        let versionsSkipped = 0;
        let effectivePublishedVersionId = initialPublishedVersionId;

        for (const version of quiz.versions) {
          const { quizVersionId, inserted } = await ensureQuizVersion(
            tx,
            ctx,
            quizId,
            quizCreatorId,
            version,
          );

          if (inserted) {
            versionsInserted += 1;
          } else {
            versionsSkipped += 1;
          }

          if (version.questions.length > 0) {
            await ensureQuestions(tx, ctx, quizVersionId, version.questions);
          }

          if (version.status === 'published') {
            effectivePublishedVersionId = quizVersionId;
            await tx
              .update(quizzes)
              .set({ publishedVersionId: quizVersionId, updatedAt: ctx.nowIso })
              .where(eq(quizzes.quizId, quizId));
          }

          logger.info(
            `v${version.versionNumber} [${version.status}] with ${version.questions.length} questions`,
          );

          recorder.record({
            kind: 'Quiz Versions',
            id: `${quiz.slug}@v${version.versionNumber}`,
            fields: {
              quiz: quiz.slug,
              version: String(version.versionNumber),
              status: version.status,
              questions: String(version.questions.length),
              difficulty: version.difficulty,
              durationMs: String(version.durationMs),
              rewardXp: String(version.rewardXp),
            },
            details: {
              quizVersionId,
              quizId,
              quizSlug: quiz.slug,
              versionNumber: version.versionNumber,
              status: version.status,
              difficulty: version.difficulty,
              durationMs: version.durationMs,
              passingScorePercent: version.passingScorePercent,
              rewardXp: version.rewardXp,
              createdByUserId: quizCreatorId,
              publishedAt: version.status === 'published' ? ctx.nowIso : null,
              archivedAt: version.status === 'archived' ? ctx.nowIso : null,
              createdAt: ctx.nowIso,
              updatedAt: ctx.nowIso,
            },
          });
        }

        recorder.record({
          kind: 'Quizzes',
          id: quiz.slug,
          fields: {
            slug: quiz.slug,
            title: quiz.title,
            creator: quiz.creatorUsername,
            versions: String(quiz.versions.length),
            category: taxonomy.categorySlug ?? '',
            tags: (quiz.tagSlugs ?? []).join(', '),
          },
          details: {
            quizId,
            creatorId: quizCreatorId,
            title: quiz.title,
            slug: quiz.slug,
            description: quiz.description,
            isFeatured: quiz.isFeatured,
            isHidden: quiz.isHidden,
            isVerified: false,
            publishedVersionId: effectivePublishedVersionId,
            categoryId: taxonomy.categoryId,
            categorySlug: taxonomy.categorySlug,
            tagIds: taxonomy.tagIds,
            createdAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          },
        });

        summaries.push({
          domain: `quiz:${quiz.slug}`,
          inserted: versionsInserted,
          updated: 0,
          skipped: versionsSkipped,
        });
      });
    }

    return summaries;
  },
});
