import { TOURNAMENT_MIN_START_LEAD_TIME_MS } from '../tournament.constants';
import { TournamentValidationError } from './errors';

export interface ValidateTournamentScheduleParams {
  startAt: string;
  endAt: string;
  nowMs: number;
  requireLeadTime: boolean;
}

export function validateTournamentSchedule(params: ValidateTournamentScheduleParams): void {
  const startMs = new Date(params.startAt).getTime();
  const endMs = new Date(params.endAt).getTime();

  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new TournamentValidationError('startAt and endAt must be valid ISO 8601 timestamps');
  }

  if (params.requireLeadTime && startMs < params.nowMs + TOURNAMENT_MIN_START_LEAD_TIME_MS) {
    throw new TournamentValidationError(
      'startAt must be at least 1 day (24 hours) after the current time',
    );
  }

  if (endMs <= startMs) {
    throw new TournamentValidationError('endAt must be after startAt');
  }
}
