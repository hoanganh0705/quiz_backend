export const TOURNAMENT_DIFFICULTIES = ['easy', 'medium', 'hard'] as const;

export type TournamentDifficulty = (typeof TOURNAMENT_DIFFICULTIES)[number];

export const TOURNAMENT_STATUSES = ['registration', 'ongoing', 'finished', 'cancelled'] as const;

export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

export const TOURNAMENT_ROUND_STATUSES = ['pending', 'open', 'finished'] as const;

export type TournamentRoundStatus = (typeof TOURNAMENT_ROUND_STATUSES)[number];

export const TOURNAMENT_PARTICIPANT_STATUSES = ['active', 'withdrawn', 'completed'] as const;

export type TournamentParticipantStatus = (typeof TOURNAMENT_PARTICIPANT_STATUSES)[number];

export type TournamentCursorPayload = {
  createdAt: string;
  tournamentId: string;
};
