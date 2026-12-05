import { eq, inArray } from 'drizzle-orm';
import {
  assertUniqueBy,
  logger,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import {
  quizAnswerOptions,
  quizAttemptAnswers,
  quizAttempts,
  quizQuestions,
  quizVersions,
} from '@/core/database/schema';
import { AttemptScoringService } from '@/modules/attempt/domain/attempt-scoring.service';

interface AttemptSeedConfig {
  attemptId: string;
  username: string;
  quizSlug: string;
  scorePercent: number;
  status: 'completed' | 'started';
  daysAgo: number;
  durationMs: number;
}

const ATTEMPT_SEEDS: readonly AttemptSeedConfig[] = [
  // learner_user history (realistic mix of pass/fail/in-progress)
  {
    attemptId: '80000000-0000-7000-8000-000000000001',
    username: 'learner_user',
    quizSlug: 'javascript-fundamentals',
    scorePercent: 80,
    status: 'completed',
    daysAgo: 3,
    durationMs: 140_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000002',
    username: 'learner_user',
    quizSlug: 'world-history-chronicles',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 2,
    durationMs: 180_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000003',
    username: 'learner_user',
    quizSlug: 'algorithms-advanced',
    scorePercent: 33.33,
    status: 'completed',
    daysAgo: 1,
    durationMs: 240_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000004',
    username: 'learner_user',
    quizSlug: 'modern-science-wonders',
    scorePercent: 80,
    status: 'completed',
    daysAgo: 1,
    durationMs: 160_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000005',
    username: 'learner_user',
    quizSlug: 'system-design-v2',
    scorePercent: 0,
    status: 'started',
    daysAgo: 0,
    durationMs: 45_000,
  },

  // power_user history (flawless master)
  {
    attemptId: '80000000-0000-7000-8000-000000000006',
    username: 'power_user',
    quizSlug: 'javascript-fundamentals',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 5,
    durationMs: 85_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000007',
    username: 'power_user',
    quizSlug: 'system-design-v2',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 4,
    durationMs: 120_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000008',
    username: 'power_user',
    quizSlug: 'algorithms-advanced',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 3,
    durationMs: 110_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000009',
    username: 'power_user',
    quizSlug: 'world-history-chronicles',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 2,
    durationMs: 95_000,
  },
  {
    attemptId: '80000000-0000-7000-8000-000000000010',
    username: 'power_user',
    quizSlug: 'world-geography-explorer',
    scorePercent: 100,
    status: 'completed',
    daysAgo: 1,
    durationMs: 90_000,
  },
];

export const createAttemptDomain = (): SeedDomain => ({
  domain: 'quiz_attempts',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    assertUniqueBy(ATTEMPT_SEEDS, (seed) => seed.attemptId, 'attemptId');

    const now = new Date(ctx.nowIso).getTime();
    const lookup = new SeedLookup(tx);

    let insertedAttempts = 0;
    let skippedAttempts = 0;
    let insertedAnswers = 0;
    let skippedAnswers = 0;

    for (const config of ATTEMPT_SEEDS) {
      const userId = await lookup.userIdByUsername(config.username);
      const quizVersionId = await lookup.publishedVersionIdByQuizSlug(config.quizSlug);

      if (!quizVersionId) {
        logger.warn(`Attempt seed: quiz "${config.quizSlug}" published version not found.`);
        skippedAttempts += 1;
        continue;
      }

      const [versionMeta] = await tx
        .select({
          passingScorePercent: quizVersions.passingScorePercent,
          rewardXp: quizVersions.rewardXp,
        })
        .from(quizVersions)
        .where(eq(quizVersions.quizVersionId, quizVersionId))
        .limit(1);

      const questions = await tx
        .select({
          questionId: quizQuestions.questionId,
          position: quizQuestions.position,
        })
        .from(quizQuestions)
        .where(eq(quizQuestions.quizVersionId, quizVersionId))
        .orderBy(quizQuestions.position);

      if (!versionMeta || questions.length === 0) {
        skippedAttempts += 1;
        continue;
      }

      const totalQuestions = questions.length;
      const targetCorrectCount =
        config.status === 'completed'
          ? Math.round((config.scorePercent / 100) * totalQuestions)
          : 0;

      const startedAt = new Date(
        now - config.daysAgo * 86_400_000 - config.durationMs,
      ).toISOString();
      const finishedAt =
        config.status === 'completed'
          ? new Date(now - config.daysAgo * 86_400_000).toISOString()
          : null;

      const xpEarned =
        config.status === 'completed'
          ? AttemptScoringService.calculateXpEarned(
              String(config.scorePercent),
              versionMeta.passingScorePercent,
              versionMeta.rewardXp,
            )
          : 0;

      const inserted = await tx
        .insert(quizAttempts)
        .values({
          attemptId: config.attemptId,
          userId,
          quizVersionId,
          contextType: 'solo',
          status: config.status,
          scorePercent: config.status === 'completed' ? String(config.scorePercent) : null,
          correctCount: config.status === 'completed' ? targetCorrectCount : null,
          startedAt,
          finishedAt,
          timeTakenMs: config.status === 'completed' ? config.durationMs : null,
          xpEarned,
          createdAt: startedAt,
          updatedAt: finishedAt ?? startedAt,
        })
        .onConflictDoNothing({ target: quizAttempts.attemptId })
        .returning({ attemptId: quizAttempts.attemptId });

      if (inserted.length === 0) {
        skippedAttempts += 1;
        continue;
      }

      insertedAttempts += 1;

      const questionIds = questions.map((q) => q.questionId);
      const allOptions = await tx
        .select({
          questionId: quizAnswerOptions.questionId,
          optionId: quizAnswerOptions.optionId,
          isCorrect: quizAnswerOptions.isCorrect,
        })
        .from(quizAnswerOptions)
        .where(inArray(quizAnswerOptions.questionId, questionIds));

      const optionsByQuestion = new Map<string, Array<{ optionId: string; isCorrect: boolean }>>();
      for (const opt of allOptions) {
        const list = optionsByQuestion.get(opt.questionId) ?? [];
        list.push({ optionId: opt.optionId, isCorrect: opt.isCorrect });
        optionsByQuestion.set(opt.questionId, list);
      }

      const numQuestionsToAnswer =
        config.status === 'completed' ? totalQuestions : Math.min(2, totalQuestions);

      let correctAssigned = 0;
      const answerRows: Array<{
        attemptId: string;
        questionId: string;
        selectedOptionId: string;
        answeredAt: string;
        timeTakenMs: number;
      }> = [];

      for (let i = 0; i < numQuestionsToAnswer; i += 1) {
        const q = questions[i];
        const options = optionsByQuestion.get(q.questionId) ?? [];
        if (options.length === 0) continue;

        let selectedOptionId: string;
        if (correctAssigned < targetCorrectCount) {
          const correctOpt = options.find((o) => o.isCorrect);
          selectedOptionId = correctOpt ? correctOpt.optionId : options[0].optionId;
          correctAssigned += 1;
        } else {
          const wrongOpt = options.find((o) => !o.isCorrect);
          selectedOptionId = wrongOpt ? wrongOpt.optionId : options[0].optionId;
        }

        const answerTime = new Date(new Date(startedAt).getTime() + (i + 1) * 20_000).toISOString();

        answerRows.push({
          attemptId: config.attemptId,
          questionId: q.questionId,
          selectedOptionId,
          answeredAt: answerTime,
          timeTakenMs: 20_000,
        });
      }

      if (answerRows.length > 0) {
        const insertedAnswerRows = await tx
          .insert(quizAttemptAnswers)
          .values(answerRows)
          .onConflictDoNothing({
            target: [quizAttemptAnswers.attemptId, quizAttemptAnswers.questionId],
          })
          .returning({ attemptAnswerId: quizAttemptAnswers.attemptAnswerId });
        insertedAnswers += insertedAnswerRows.length;
        skippedAnswers += answerRows.length - insertedAnswerRows.length;
      }
    }

    logger.info(
      `Seeded quiz attempts (inserted=${insertedAttempts}, skipped=${skippedAttempts}, answers=${insertedAnswers})`,
    );

    return [
      {
        domain: 'quiz_attempts',
        inserted: insertedAttempts,
        updated: 0,
        skipped: skippedAttempts,
      },
      {
        domain: 'quiz_attempt_answers',
        inserted: insertedAnswers,
        updated: 0,
        skipped: skippedAnswers,
      },
    ];
  },
});
