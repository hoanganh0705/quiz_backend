import type { PinoLogger } from 'nestjs-pino';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { DrizzleDB } from '@/core/database/database.module';
import type { CategoryRepositoryPort } from '@/modules/category/domain/ports';
import { TOURNAMENT_MIN_START_LEAD_TIME_MS } from '../tournament.constants';
import { TournamentValidationError } from './errors';
import type { TournamentRepositoryPort, TournamentRow } from './ports';
import type { TournamentDomainEventBusPort } from './ports/tournament-domain-event-bus.port';
import type { TournamentOutboxPort } from './ports/tournament-outbox.port';
import { TournamentService } from './tournament.service';

function makeLogger(): PinoLogger {
  return {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    fatal: jest.fn(),
  } as unknown as PinoLogger;
}

const ADMIN_USER: JwtPayload = {
  sub: 'user-admin-1',
  role: 'admin',
  sessionId: 'sess-1',
};

describe('TournamentService schedule validation', () => {
  let service: TournamentService;
  let tournamentRepository: jest.Mocked<TournamentRepositoryPort>;
  let eventBus: jest.Mocked<TournamentDomainEventBusPort>;
  let tournamentOutbox: jest.Mocked<TournamentOutboxPort>;
  let categoryRepository: jest.Mocked<CategoryRepositoryPort>;

  beforeEach(() => {
    tournamentRepository = {
      createTournament: jest.fn(),
      getTournamentById: jest.fn(),
      updateTournament: jest.fn(),
    } as unknown as jest.Mocked<TournamentRepositoryPort>;

    eventBus = {
      publish: jest.fn(),
    } as unknown as jest.Mocked<TournamentDomainEventBusPort>;

    tournamentOutbox = {
      scheduleTournamentEvent: jest.fn(),
      scheduleTournamentEventsBatch: jest.fn(),
    };

    categoryRepository = {
      findById: jest.fn(),
    } as unknown as jest.Mocked<CategoryRepositoryPort>;

    service = new TournamentService(
      tournamentRepository,
      eventBus,
      tournamentOutbox,
      categoryRepository,
      {} as DrizzleDB,
      makeLogger(),
    );
  });

  describe('createTournament', () => {
    it('rejects startAt in the past', async () => {
      const startAt = new Date(Date.now() - 60_000).toISOString();
      const endAt = new Date(Date.now() + 3_600_000).toISOString();

      await expect(
        service.createTournament(ADMIN_USER, {
          title: 'Past Cup',
          difficulty: 'medium',
          startAt,
          endAt,
        }),
      ).rejects.toThrow(TournamentValidationError);
    });

    it('rejects startAt less than 1 day (24 hours) from now', async () => {
      const startAt = new Date(
        Date.now() + TOURNAMENT_MIN_START_LEAD_TIME_MS - 60_000,
      ).toISOString();
      const endAt = new Date(
        Date.now() + TOURNAMENT_MIN_START_LEAD_TIME_MS + 3_600_000,
      ).toISOString();

      await expect(
        service.createTournament(ADMIN_USER, {
          title: 'Too Soon Cup',
          difficulty: 'easy',
          startAt,
          endAt,
        }),
      ).rejects.toThrow('startAt must be at least 1 day (24 hours) after the current time');
    });

    it('rejects endAt <= startAt', async () => {
      const startAt = new Date(
        Date.now() + TOURNAMENT_MIN_START_LEAD_TIME_MS + 60_000,
      ).toISOString();

      await expect(
        service.createTournament(ADMIN_USER, {
          title: 'Bad Window Cup',
          difficulty: 'hard',
          startAt,
          endAt: startAt,
        }),
      ).rejects.toThrow('endAt must be after startAt');
    });

    it('creates tournament when startAt is at least 1 day ahead and endAt > startAt', async () => {
      const startAt = new Date(
        Date.now() + TOURNAMENT_MIN_START_LEAD_TIME_MS + 60_000,
      ).toISOString();
      const endAt = new Date(
        Date.now() + TOURNAMENT_MIN_START_LEAD_TIME_MS + 7_200_000,
      ).toISOString();
      const createdRow = {
        tournamentId: 't-1',
        title: 'Valid Cup',
        difficulty: 'medium',
        status: 'registration',
        startAt,
        endAt,
        ownerUserId: ADMIN_USER.sub,
      } as unknown as TournamentRow;

      tournamentRepository.createTournament.mockResolvedValue({
        tournamentId: 't-1',
      });
      tournamentRepository.getTournamentById.mockResolvedValue(createdRow);

      const result = await service.createTournament(ADMIN_USER, {
        title: 'Valid Cup',
        difficulty: 'medium',
        startAt,
        endAt,
      });

      expect(result).toEqual(createdRow);
      expect(tournamentRepository.createTournament).toHaveBeenCalledTimes(1);
    });
  });

  describe('updateTournament', () => {
    it('rejects rescheduling startAt to less than 1 day from now', async () => {
      const existingStart = new Date(
        Date.now() + 3 * TOURNAMENT_MIN_START_LEAD_TIME_MS,
      ).toISOString();
      const existingEnd = new Date(
        Date.now() + 3 * TOURNAMENT_MIN_START_LEAD_TIME_MS + 3_600_000,
      ).toISOString();
      tournamentRepository.getTournamentById.mockResolvedValue({
        tournamentId: 't-1',
        title: 'Existing',
        difficulty: 'medium',
        status: 'registration',
        startAt: existingStart,
        endAt: existingEnd,
        maxParticipants: null,
        ownerUserId: ADMIN_USER.sub,
        deletedAt: null,
      } as unknown as TournamentRow);

      await expect(
        service.updateTournament('t-1', ADMIN_USER, {
          startAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      ).rejects.toThrow('startAt must be at least 1 day (24 hours) after the current time');
    });

    it('allows title-only edit when existing startAt is within 24 hours', async () => {
      const existingStart = new Date(Date.now() + 3_600_000).toISOString();
      const existingEnd = new Date(Date.now() + 7_200_000).toISOString();
      const existingRow = {
        tournamentId: 't-1',
        title: 'Existing',
        difficulty: 'medium',
        status: 'registration',
        startAt: existingStart,
        endAt: existingEnd,
        maxParticipants: null,
        ownerUserId: ADMIN_USER.sub,
        deletedAt: null,
      } as unknown as TournamentRow;
      tournamentRepository.getTournamentById.mockResolvedValue(existingRow);
      tournamentRepository.updateTournament.mockResolvedValue({
        ...existingRow,
        title: 'Updated Title',
      });

      const updated = await service.updateTournament('t-1', ADMIN_USER, {
        title: 'Updated Title',
      });

      expect(updated.title).toBe('Updated Title');
    });
  });

  describe('createTournamentRound authorization and validation', () => {
    it('rejects round creation when caller is neither owner nor admin', async () => {
      const existingRow = {
        tournamentId: 't-1',
        title: 'Existing',
        difficulty: 'medium',
        status: 'registration',
        startAt: new Date(Date.now() + 86_400_000).toISOString(),
        endAt: new Date(Date.now() + 172_800_000).toISOString(),
        maxParticipants: null,
        ownerUserId: 'different-owner',
        deletedAt: null,
      } as unknown as TournamentRow;
      tournamentRepository.getTournamentById.mockResolvedValue(existingRow);

      await expect(
        service.createTournamentRound(
          't-1',
          { name: 'Round 1', quizVersionId: 'qv-1' },
          { sub: 'non-owner-user', role: 'moderator' } as never,
        ),
      ).rejects.toThrow();
    });

    it('rejects round creation when endAt <= startAt', async () => {
      const start = new Date(Date.now() + 90_000_000).toISOString();
      const existingRow = {
        tournamentId: 't-1',
        title: 'Existing',
        difficulty: 'medium',
        status: 'registration',
        startAt: new Date(Date.now() + 86_400_000).toISOString(),
        endAt: new Date(Date.now() + 172_800_000).toISOString(),
        maxParticipants: null,
        ownerUserId: ADMIN_USER.sub,
        deletedAt: null,
      } as unknown as TournamentRow;
      tournamentRepository.getTournamentById.mockResolvedValue(existingRow);

      await expect(
        service.createTournamentRound(
          't-1',
          { name: 'Round 1', quizVersionId: 'qv-1', startAt: start, endAt: start },
          ADMIN_USER,
        ),
      ).rejects.toThrow('Round endAt must be strictly after startAt');
    });
  });

  describe('listTournaments cursor validation', () => {
    it('throws TournamentValidationError on malformed base64 cursor instead of SyntaxError', async () => {
      await expect(
        service.listTournaments({ cursor: 'not-valid-json-cursor!!!', limit: 20 }),
      ).rejects.toThrow('Malformed pagination cursor');
    });
  });
});
