import { and, eq, inArray } from 'drizzle-orm';
import {
  logger,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import {
  dailyChallenge,
  dailyChallengeAttempt,
  quizAnswerOptions,
  quizQuestions,
  quizVersions,
} from '@/core/database/schema';

export const createDailyChallengeDomain = (): SeedDomain => ({
  domain: 'daily_challenge',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const lookup = new SeedLookup(tx);

    const quizSlug = 'javascript-fundamentals';
    const quizId = await lookup.quizIdBySlug(quizSlug);
    const quizVersionId = await lookup.publishedVersionIdByQuizSlug(quizSlug);
    const powerUserId = await lookup.userIdByUsername('power_user');

    if (!quizId || !quizVersionId) {
      logger.warn(`Daily challenge seed: quiz "${quizSlug}" or published version not found.`);
      return [
        { domain: 'daily_challenge', inserted: 0, updated: 0, skipped: 1 },
        { domain: 'daily_challenge_attempt', inserted: 0, updated: 0, skipped: 1 },
      ];
    }

    const [versionMeta] = await tx
      .select({ rewardXp: quizVersions.rewardXp })
      .from(quizVersions)
      .where(eq(quizVersions.quizVersionId, quizVersionId))
      .limit(1);

    const questions = await tx
      .select({ questionId: quizQuestions.questionId, position: quizQuestions.position })
      .from(quizQuestions)
      .where(eq(quizQuestions.quizVersionId, quizVersionId))
      .orderBy(quizQuestions.position);

    const questionIds = questions.map((q) => q.questionId);
    const correctOptions =
      questionIds.length > 0
        ? await tx
            .select({
              questionId: quizAnswerOptions.questionId,
              optionId: quizAnswerOptions.optionId,
            })
            .from(quizAnswerOptions)
            .where(
              and(
                inArray(quizAnswerOptions.questionId, questionIds),
                eq(quizAnswerOptions.isCorrect, true),
              ),
            )
        : [];

    const correctByQuestion = new Map(correctOptions.map((o) => [o.questionId, o.optionId]));
    const orderedAnswers = questions
      .map((q) => correctByQuestion.get(q.questionId))
      .filter((id): id is string => id !== undefined);

    const nowMs = new Date(ctx.nowIso).getTime();
    const todayDate = ctx.nowIso.slice(0, 10);
    const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

    const [existing] = await tx
      .select({ challengeId: dailyChallenge.challengeId })
      .from(dailyChallenge)
      .where(eq(dailyChallenge.challengeDate, todayDate))
      .limit(1);

    let challengeId: string;
    let insertedChallenges = 0;
    let skippedChallenges = 0;

    if (existing) {
      challengeId = existing.challengeId;
      skippedChallenges = 1;
    } else {
      const [created] = await tx
        .insert(dailyChallenge)
        .values({
          challengeDate: todayDate,
          quizId,
          quizVersionId,
          rewardXp: versionMeta?.rewardXp ?? 100,
          totalQuestions: questions.length,
          createdAt: ctx.nowIso,
          expiresAt,
        })
        .returning({ challengeId: dailyChallenge.challengeId });
      challengeId = created.challengeId;
      insertedChallenges = 1;
    }

    const insertedAttempts = await tx
      .insert(dailyChallengeAttempt)
      .values({
        challengeId,
        userId: powerUserId,
        answers: orderedAnswers,
        nextQuestionIndex: orderedAnswers.length,
        totalQuestions: questions.length,
        scorePercent: '100.00',
        completedAt: ctx.nowIso,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      })
      .onConflictDoNothing({
        target: [dailyChallengeAttempt.userId, dailyChallengeAttempt.challengeId],
      })
      .returning({ attemptId: dailyChallengeAttempt.attemptId });

    logger.info(`Seeded daily challenge for date ${todayDate}`);

    return [
      {
        domain: 'daily_challenge',
        inserted: insertedChallenges,
        updated: 0,
        skipped: skippedChallenges,
      },
      {
        domain: 'daily_challenge_attempt',
        inserted: insertedAttempts.length,
        updated: 0,
        skipped: insertedAttempts.length === 0 ? 1 : 0,
      },
    ];
  },
});
