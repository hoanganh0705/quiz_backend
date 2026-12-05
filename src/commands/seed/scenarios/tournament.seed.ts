import { and, eq, sql } from 'drizzle-orm';
import {
  logger,
  recorder,
  type SeedContext,
  type SeedDomain,
  type SeedSummary,
  type SeedTx,
  type TournamentSeed,
} from '../infrastructure';
import { SeedLookup } from '../shared/seed-lookup';
import { tournamentParticipants, tournamentRounds, tournaments } from '@/core/database/schema';

const DAY_MS = 86_400_000;

export const buildTournamentSeeds = (nowMs: number): TournamentSeed[] => [
  {
    title: 'Weekly Challenge: Algorithms',
    description: 'Test your algorithmic thinking with our weekly challenge.',
    difficulty: 'hard',
    status: 'registration',
    prize: '500 XP + Champion Badge',
    startAt: new Date(nowMs + 7 * DAY_MS).toISOString(),
    endAt: new Date(nowMs + 8 * DAY_MS).toISOString(),
    maxParticipants: 50,
    categorySlug: 'technology',
    quizSlugs: ['algorithms-advanced'],
  },
  {
    title: 'Monthly JavaScript Showdown',
    description: 'Monthly competition for JavaScript enthusiasts.',
    difficulty: 'medium',
    status: 'ongoing',
    prize: '1000 XP + Expert Badge',
    startAt: new Date(nowMs - 5 * DAY_MS).toISOString(),
    endAt: new Date(nowMs + 2 * DAY_MS).toISOString(),
    maxParticipants: 100,
    categorySlug: 'technology',
    quizSlugs: ['javascript-fundamentals'],
  },
  {
    title: 'April System Design Cup',
    description: 'The inaugural system design tournament.',
    difficulty: 'medium',
    status: 'finished',
    prize: '2000 XP + Champion Badge',
    startAt: new Date(nowMs - 30 * DAY_MS).toISOString(),
    endAt: new Date(nowMs - 23 * DAY_MS).toISOString(),
    maxParticipants: 200,
    categorySlug: 'technology',
    quizSlugs: ['system-design-v2'],
  },
];

export const createTournamentDomain = (): SeedDomain => ({
  domain: 'tournaments',
  run: async (tx: SeedTx, ctx: SeedContext): Promise<SeedSummary[]> => {
    const nowMs = new Date(ctx.nowIso).getTime();
    const tournamentSeeds = buildTournamentSeeds(nowMs);
    const lookup = new SeedLookup(tx);
    const summaries: SeedSummary[] = [];

    for (const tournament of tournamentSeeds) {
      let inserted = 0;
      let skipped = 0;

      await logger.group(`Tournament: ${tournament.title}`, async () => {
        const categoryId = tournament.categorySlug
          ? await lookup.categoryIdBySlug(tournament.categorySlug)
          : null;

        const [existing] = await tx
          .select({
            tournamentId: tournaments.tournamentId,
            startAt: tournaments.startAt,
            endAt: tournaments.endAt,
            categoryId: tournaments.categoryId,
          })
          .from(tournaments)
          .where(eq(tournaments.title, tournament.title))
          .limit(1);

        let tournamentId: string;
        let persistedStartAt: string;
        let persistedEndAt: string;
        let persistedCategoryId: string | null;

        if (existing) {
          tournamentId = existing.tournamentId;
          persistedStartAt = existing.startAt;
          persistedEndAt = existing.endAt;
          persistedCategoryId = existing.categoryId;
          skipped = 1;
        } else {
          const ownerUserId = await lookup.userIdByUsername('admin_master');

          const [created] = await tx
            .insert(tournaments)
            .values({
              title: tournament.title,
              description: tournament.description,
              difficulty: tournament.difficulty,
              status: tournament.status,
              prize: tournament.prize,
              startAt: tournament.startAt,
              endAt: tournament.endAt,
              maxParticipants: tournament.maxParticipants,
              categoryId,
              ownerUserId,
              createdAt: ctx.nowIso,
              updatedAt: ctx.nowIso,
            })
            .returning({
              tournamentId: tournaments.tournamentId,
              startAt: tournaments.startAt,
              endAt: tournaments.endAt,
              categoryId: tournaments.categoryId,
            });

          tournamentId = created.tournamentId;
          persistedStartAt = created.startAt;
          persistedEndAt = created.endAt;
          persistedCategoryId = created.categoryId;
          inserted = 1;
          logger.info(`Created tournament: ${tournament.title}`);
        }

        recorder.record({
          kind: 'Tournaments',
          id: tournament.title,
          fields: {
            title: tournament.title,
            status: tournament.status,
            difficulty: tournament.difficulty,
            startAt: persistedStartAt,
            endAt: persistedEndAt,
            rounds: String(tournament.quizSlugs.length),
            quizzes: tournament.quizSlugs.join(', '),
            category: tournament.categorySlug ?? '',
          },
          details: {
            tournamentId,
            title: tournament.title,
            description: tournament.description,
            difficulty: tournament.difficulty,
            status: tournament.status,
            prize: tournament.prize,
            startAt: persistedStartAt,
            endAt: persistedEndAt,
            maxParticipants: tournament.maxParticipants,
            categoryId: persistedCategoryId,
            categorySlug: tournament.categorySlug,
          },
        });

        let roundNumber = 1;
        for (const quizSlug of tournament.quizSlugs) {
          const quizVersionId = await lookup.publishedVersionIdByQuizSlug(quizSlug);
          if (!quizVersionId) {
            logger.warn(`No published version for quiz "${quizSlug}", skipping round`);
            continue;
          }

          const roundStatus =
            tournament.status === 'finished'
              ? ('finished' as const)
              : tournament.status === 'ongoing'
                ? ('open' as const)
                : ('pending' as const);

          const [existingRound] = await tx
            .select({ roundId: tournamentRounds.roundId })
            .from(tournamentRounds)
            .where(
              and(
                eq(tournamentRounds.tournamentId, tournamentId),
                eq(tournamentRounds.roundNumber, roundNumber),
              ),
            )
            .limit(1);

          let roundId: string;
          if (!existingRound) {
            const [createdRound] = await tx
              .insert(tournamentRounds)
              .values({
                tournamentId,
                roundNumber,
                name: `Round ${roundNumber}: ${quizSlug}`,
                description: `Quiz: ${quizSlug}`,
                quizVersionId,
                status: roundStatus,
                isElimination: false,
                participantLimit: null,
                createdAt: ctx.nowIso,
                updatedAt: ctx.nowIso,
              })
              .returning({ roundId: tournamentRounds.roundId });
            roundId = createdRound.roundId;
            logger.info(`Created round ${roundNumber} using ${quizSlug} (published version)`);
          } else {
            roundId = existingRound.roundId;
          }

          recorder.record({
            kind: 'Tournament Rounds',
            id: `${tournament.title}:round${roundNumber}`,
            fields: {
              tournament: tournament.title,
              round: String(roundNumber),
              name: `Round ${roundNumber}: ${quizSlug}`,
              quizSlug,
              status: roundStatus,
            },
            details: {
              roundId,
              tournamentId,
              roundNumber,
              quizVersionId,
              status: roundStatus,
            },
          });

          roundNumber += 1;
        }

        if (tournament.status === 'finished') {
          const leaderboardData = [
            { username: 'power_user', score: 250, timeMs: 540_000 },
            { username: 'learner_user', score: 200, timeMs: 610_000 },
          ];

          for (let idx = 0; idx < leaderboardData.length; idx += 1) {
            const entry = leaderboardData[idx];
            const rankFinal = idx + 1;
            const userId = await lookup.userIdByUsername(entry.username);

            const [participant] = await tx
              .insert(tournamentParticipants)
              .values({
                tournamentId,
                userId,
                registeredAt: persistedStartAt,
                totalScore: entry.score,
                totalTimeMs: entry.timeMs,
                rankFinal,
                status: 'completed',
                updatedAt: ctx.nowIso,
              })
              .onConflictDoUpdate({
                target: [tournamentParticipants.tournamentId, tournamentParticipants.userId],
                set: {
                  totalScore: entry.score,
                  totalTimeMs: entry.timeMs,
                  rankFinal,
                  status: 'completed',
                  updatedAt: ctx.nowIso,
                },
              })
              .returning({
                participantId: tournamentParticipants.participantId,
                inserted: sql<boolean>`xmax = 0`,
              });

            logger.info(`Leaderboard: ${entry.username} score=${entry.score} rank=${rankFinal}`);

            recorder.record({
              kind: 'Tournament Participants',
              id: `${tournament.title}:${entry.username}`,
              fields: {
                tournament: tournament.title,
                username: entry.username,
                score: String(entry.score),
                timeMs: String(entry.timeMs),
                rank: String(rankFinal),
                status: 'completed',
              },
              details: {
                participantId: participant.participantId,
                tournamentId,
                userId,
                username: entry.username,
                registeredAt: persistedStartAt,
                totalScore: entry.score,
                totalTimeMs: entry.timeMs,
                rankFinal,
                status: 'completed',
              },
            });
          }
        }
      });

      summaries.push({
        domain: `tournament:${tournament.title}`,
        inserted,
        updated: 0,
        skipped,
      });
    }

    return summaries;
  },
});
