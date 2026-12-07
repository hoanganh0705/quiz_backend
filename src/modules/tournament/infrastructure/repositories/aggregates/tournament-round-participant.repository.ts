import { Inject, Injectable } from '@nestjs/common';

import { and, count, eq } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import {
  quizAttempts,
  tournamentParticipants,
  tournamentRoundParticipants,
  tournamentRounds,
  tournaments,
} from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import type { DrizzleDB } from '@/core/database/database.module';
import type { TournamentRoundParticipantRow } from '@/modules/tournament/domain/ports';

/**
 * Round-participant aggregate — owns all read/write operations on the
 * `tournament_round_participants` table plus the quiz-attempt creation
 * methods (`startRoundAttemptTx`, `createAttemptForRound`).
 */
@Injectable()
export class TournamentRoundParticipantRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async getRoundParticipant(
    roundId: string,
    participantId: string,
  ): Promise<TournamentRoundParticipantRow | null> {
    const [row] = await this.db
      .select({
        roundParticipantId: tournamentRoundParticipants.roundParticipantId,
        roundId: tournamentRoundParticipants.roundId,
        participantId: tournamentRoundParticipants.participantId,
        attemptId: tournamentRoundParticipants.attemptId,
        joinedAt: tournamentRoundParticipants.joinedAt,
        roundScore: tournamentRoundParticipants.roundScore,
        roundTimeMs: tournamentRoundParticipants.roundTimeMs,
        rankInRound: tournamentRoundParticipants.rankInRound,
        isQualified: tournamentRoundParticipants.isQualified,
        updatedAt: tournamentRoundParticipants.updatedAt,
      })
      .from(tournamentRoundParticipants)
      .where(
        and(
          eq(tournamentRoundParticipants.roundId, roundId),
          eq(tournamentRoundParticipants.participantId, participantId),
        ),
      )
      .limit(1);

    return row ?? null;
  }

  async createRoundParticipant(params: {
    roundId: string;
    participantId: string;
    nowIso: string;
  }): Promise<TournamentRoundParticipantRow> {
    const [row] = await this.db
      .insert(tournamentRoundParticipants)
      .values({
        roundId: params.roundId,
        participantId: params.participantId,
        joinedAt: params.nowIso,
        roundScore: 0,
        roundTimeMs: 0,
        isQualified: true,
        updatedAt: params.nowIso,
      })
      .returning({
        roundParticipantId: tournamentRoundParticipants.roundParticipantId,
        roundId: tournamentRoundParticipants.roundId,
        participantId: tournamentRoundParticipants.participantId,
        attemptId: tournamentRoundParticipants.attemptId,
        joinedAt: tournamentRoundParticipants.joinedAt,
        roundScore: tournamentRoundParticipants.roundScore,
        roundTimeMs: tournamentRoundParticipants.roundTimeMs,
        rankInRound: tournamentRoundParticipants.rankInRound,
        isQualified: tournamentRoundParticipants.isQualified,
        updatedAt: tournamentRoundParticipants.updatedAt,
      });

    return row;
  }

  // Locks the round row `FOR UPDATE`, verifies tournament/round/participant state and `participantLimit`,
  // then idempotently returns an existing attempt or creates a new `quiz_attempt`.
  async startRoundAttemptTx(params: {
    roundId: string;
    participantId: string;
    userId: string;
    quizVersionId: string;
    tournamentId: string;
    nowIso: string;
  }): Promise<{
    attemptId: string;
    roundParticipant: TournamentRoundParticipantRow;
    inserted: boolean;
  }> {
    return this.db.transaction(async (tx) => {
      const [roundRow] = await tx
        .select({
          roundId: tournamentRounds.roundId,
          status: tournamentRounds.status,
          participantLimit: tournamentRounds.participantLimit,
          tournamentStatus: tournaments.status,
        })
        .from(tournamentRounds)
        .innerJoin(
          tournaments,
          and(
            eq(tournaments.tournamentId, tournamentRounds.tournamentId),
            notDeleted(tournaments.deletedAt),
          ),
        )
        .where(
          and(
            eq(tournamentRounds.roundId, params.roundId),
            eq(tournamentRounds.tournamentId, params.tournamentId),
          ),
        )
        .limit(1)
        .for('update', { of: tournamentRounds });

      if (!roundRow || roundRow.tournamentStatus !== 'ongoing' || roundRow.status !== 'open') {
        throw new Error('TOURNAMENT_ROUND_NOT_OPEN');
      }

      const [participantRow] = await tx
        .select({ status: tournamentParticipants.status })
        .from(tournamentParticipants)
        .where(
          and(
            eq(tournamentParticipants.participantId, params.participantId),
            eq(tournamentParticipants.tournamentId, params.tournamentId),
          ),
        )
        .limit(1);

      if (!participantRow || participantRow.status !== 'active') {
        throw new Error('TOURNAMENT_FORBIDDEN');
      }

      const [existingRp] = await tx
        .select({
          roundParticipantId: tournamentRoundParticipants.roundParticipantId,
          roundId: tournamentRoundParticipants.roundId,
          participantId: tournamentRoundParticipants.participantId,
          attemptId: tournamentRoundParticipants.attemptId,
          joinedAt: tournamentRoundParticipants.joinedAt,
          roundScore: tournamentRoundParticipants.roundScore,
          roundTimeMs: tournamentRoundParticipants.roundTimeMs,
          rankInRound: tournamentRoundParticipants.rankInRound,
          isQualified: tournamentRoundParticipants.isQualified,
          updatedAt: tournamentRoundParticipants.updatedAt,
        })
        .from(tournamentRoundParticipants)
        .where(
          and(
            eq(tournamentRoundParticipants.roundId, params.roundId),
            eq(tournamentRoundParticipants.participantId, params.participantId),
          ),
        )
        .limit(1)
        .for('update');

      if (existingRp?.attemptId) {
        return {
          attemptId: existingRp.attemptId,
          roundParticipant: existingRp,
          inserted: false,
        };
      }

      let roundParticipantId: string;
      let inserted = false;

      if (existingRp) {
        roundParticipantId = existingRp.roundParticipantId;
      } else {
        if (roundRow.participantLimit !== null) {
          const [countRow] = await tx
            .select({ total: count() })
            .from(tournamentRoundParticipants)
            .where(eq(tournamentRoundParticipants.roundId, params.roundId));

          if (Number(countRow?.total ?? 0) >= roundRow.participantLimit) {
            throw new Error('TOURNAMENT_FULL');
          }
        }

        const [insertedRp] = await tx
          .insert(tournamentRoundParticipants)
          .values({
            roundId: params.roundId,
            participantId: params.participantId,
            joinedAt: params.nowIso,
            roundScore: 0,
            roundTimeMs: 0,
            isQualified: true,
            updatedAt: params.nowIso,
          })
          .returning({
            roundParticipantId: tournamentRoundParticipants.roundParticipantId,
          });

        roundParticipantId = insertedRp.roundParticipantId;
        inserted = true;
      }

      const [createdAttempt] = await tx
        .insert(quizAttempts)
        .values({
          userId: params.userId,
          quizVersionId: params.quizVersionId,
          contextType: 'tournament',
          contextRefId: params.tournamentId,
          status: 'started',
          startedAt: params.nowIso,
          createdAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .returning({ attemptId: quizAttempts.attemptId });

      const [updatedRp] = await tx
        .update(tournamentRoundParticipants)
        .set({ attemptId: createdAttempt.attemptId, updatedAt: params.nowIso })
        .where(eq(tournamentRoundParticipants.roundParticipantId, roundParticipantId))
        .returning({
          roundParticipantId: tournamentRoundParticipants.roundParticipantId,
          roundId: tournamentRoundParticipants.roundId,
          participantId: tournamentRoundParticipants.participantId,
          attemptId: tournamentRoundParticipants.attemptId,
          joinedAt: tournamentRoundParticipants.joinedAt,
          roundScore: tournamentRoundParticipants.roundScore,
          roundTimeMs: tournamentRoundParticipants.roundTimeMs,
          rankInRound: tournamentRoundParticipants.rankInRound,
          isQualified: tournamentRoundParticipants.isQualified,
          updatedAt: tournamentRoundParticipants.updatedAt,
        });

      return {
        attemptId: createdAttempt.attemptId,
        roundParticipant: updatedRp,
        inserted,
      };
    });
  }
  async createAttemptForRound(params: {
    userId: string;
    quizVersionId: string;
    tournamentId: string;
    roundId: string;
    roundParticipantId: string;
    nowIso: string;
  }): Promise<{ attemptId: string }> {
    return this.db.transaction(async (tx) => {
      const [rp] = await tx
        .select({ attemptId: tournamentRoundParticipants.attemptId })
        .from(tournamentRoundParticipants)
        .where(eq(tournamentRoundParticipants.roundParticipantId, params.roundParticipantId))
        .limit(1)
        .for('update');

      if (!rp) {
        throw new Error('Round participant not found');
      }

      if (rp.attemptId) {
        return { attemptId: rp.attemptId };
      }

      const [createdAttempt] = await tx
        .insert(quizAttempts)
        .values({
          userId: params.userId,
          quizVersionId: params.quizVersionId,
          contextType: 'tournament',
          contextRefId: params.tournamentId,
          status: 'started',
          startedAt: params.nowIso,
          createdAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .returning({ attemptId: quizAttempts.attemptId });

      await tx
        .update(tournamentRoundParticipants)
        .set({ attemptId: createdAttempt.attemptId, updatedAt: params.nowIso })
        .where(eq(tournamentRoundParticipants.roundParticipantId, params.roundParticipantId));

      return { attemptId: createdAttempt.attemptId };
    });
  }
}
