import type { PinoLogger } from 'nestjs-pino';
import { TournamentLifecycleService } from './tournament-lifecycle.service';
import type { TournamentRepositoryPort } from './ports';
import type { TournamentOutboxPort } from './ports/tournament-outbox.port';
import type { CategoryRepositoryPort } from '@/modules/category/domain/ports';
import type { DrizzleDB } from '@/core/database/database.module';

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

describe('TournamentLifecycleService', () => {
  let service: TournamentLifecycleService;
  let tournamentRepository: jest.Mocked<TournamentRepositoryPort>;
  let tournamentOutbox: jest.Mocked<TournamentOutboxPort>;
  let categoryRepository: jest.Mocked<CategoryRepositoryPort>;
  let db: DrizzleDB;

  beforeEach(() => {
    tournamentRepository = {
      listTournamentsStartingSoon: jest.fn(),
      markStartingSoonNotified: jest.fn(),
      listTournamentsStartingPlay: jest.fn(),
      listDueTournamentFinalizations: jest.fn(),
      listCompletedTournaments: jest.fn(),
      listDueRoundOpens: jest.fn(),
      listDueRoundCloses: jest.fn(),
      finalizeTournament: jest.fn(),
      markTournamentStatus: jest.fn(),
      markRoundStatus: jest.fn(),
      countParticipants: jest.fn(),
      listParticipants: jest.fn(),
    } as unknown as jest.Mocked<TournamentRepositoryPort>;

    tournamentOutbox = {
      scheduleTournamentEvent: jest.fn(),
      scheduleTournamentEventsBatch: jest.fn(),
    };

    categoryRepository = {
      findById: jest.fn().mockResolvedValue({ name: 'Trivia' }),
    } as unknown as jest.Mocked<CategoryRepositoryPort>;

    db = {
      transaction: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(db)),
    } as unknown as DrizzleDB;

    service = new TournamentLifecycleService(
      tournamentRepository,
      tournamentOutbox,
      categoryRepository,
      db,
      makeLogger(),
    );
  });

  describe('dispatchStartingSoonNotifications', () => {
    const windowStartIso = '2026-01-01T00:00:00.000Z';
    const windowEndIso = '2026-01-01T00:10:00.000Z';

    it('returns 0 when no tournaments are starting soon', async () => {
      tournamentRepository.listTournamentsStartingSoon.mockResolvedValue([]);

      const result = await service.dispatchStartingSoonNotifications({
        windowStartIso,
        windowEndIso,
      });

      expect(result).toBe(0);
      expect(tournamentOutbox.scheduleTournamentEventsBatch).not.toHaveBeenCalled();
    });

    it('skips tournaments with zero participants', async () => {
      tournamentRepository.listTournamentsStartingSoon.mockResolvedValue([
        {
          tournamentId: 't-1',
          title: 'T1',
          description: null,
          difficulty: 'medium',
          status: 'registration',
          prize: null,
          startAt: '2026-01-01T01:00:00.000Z',
          endAt: '2026-01-01T02:00:00.000Z',
          maxParticipants: 100,
          categoryId: null,
          ownerUserId: 'owner-1',
          createdAt: '2025-12-31T00:00:00.000Z',
          updatedAt: '2025-12-31T00:00:00.000Z',
          deletedAt: null,
        },
      ]);
      tournamentRepository.countParticipants.mockResolvedValue(0);

      const result = await service.dispatchStartingSoonNotifications({
        windowStartIso,
        windowEndIso,
      });

      expect(result).toBe(0);
      expect(tournamentOutbox.scheduleTournamentEventsBatch).not.toHaveBeenCalled();
    });

    it('fans out a batch with one event per participant (not N+1)', async () => {
      tournamentRepository.listTournamentsStartingSoon.mockResolvedValue([
        {
          tournamentId: 't-1',
          title: 'Big Tournament',
          description: 'A tournament',
          difficulty: 'hard',
          status: 'registration',
          prize: null,
          startAt: '2026-01-01T01:00:00.000Z',
          endAt: '2026-01-01T02:00:00.000Z',
          maxParticipants: 10_000,
          categoryId: null,
          ownerUserId: 'owner-1',
          createdAt: '2025-12-31T00:00:00.000Z',
          updatedAt: '2025-12-31T00:00:00.000Z',
          deletedAt: null,
        },
      ]);
      tournamentRepository.countParticipants.mockResolvedValue(10_000);
      tournamentRepository.markStartingSoonNotified.mockResolvedValue({
        tournamentId: 't-1',
        title: 'Big Tournament',
        description: 'A tournament',
        difficulty: 'hard',
        status: 'registration',
        prize: null,
        startAt: '2026-01-01T01:00:00.000Z',
        endAt: '2026-01-01T02:00:00.000Z',
        maxParticipants: 10_000,
        categoryId: null,
        ownerUserId: 'owner-1',
        createdAt: '2025-12-31T00:00:00.000Z',
        updatedAt: '2025-12-31T00:00:00.000Z',
        deletedAt: null,
      });
      const participants = Array.from({ length: 10_000 }, (_, i) => ({
        userId: `user-${i}`,
        username: `user_${i}`,
        registeredAt: '2025-12-30T00:00:00.000Z',
      }));
      tournamentRepository.listParticipants.mockResolvedValue({
        items: participants,
        total: 10_000,
      });

      const result = await service.dispatchStartingSoonNotifications({
        windowStartIso,
        windowEndIso,
      });

      expect(result).toBe(10_000);
      expect(tournamentOutbox.scheduleTournamentEventsBatch).toHaveBeenCalledTimes(10);
      expect(tournamentOutbox.scheduleTournamentEventsBatch).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            eventType: 'tournament.starting_soon',
            idempotencyKey: 'tournament:starting_soon:t-1:user-0',
            payload: expect.objectContaining({
              startsAt: '2026-01-01T01:00:00.000Z',
            }),
          }),
        ]),
        db,
        expect.any(String),
      );
      const totalScheduled = tournamentOutbox.scheduleTournamentEventsBatch.mock.calls.reduce(
        (sum, call) => sum + (call[0] as unknown[]).length,
        0,
      );
      expect(totalScheduled).toBe(10_000);
    });

    it('never calls the per-event scheduleTournamentEvent API', async () => {
      tournamentRepository.listTournamentsStartingSoon.mockResolvedValue([
        {
          tournamentId: 't-2',
          title: 'Small',
          description: null,
          difficulty: 'easy',
          status: 'registration',
          prize: null,
          startAt: '2026-01-01T01:00:00.000Z',
          endAt: '2026-01-01T02:00:00.000Z',
          maxParticipants: 5,
          categoryId: null,
          ownerUserId: 'owner-1',
          createdAt: '2025-12-31T00:00:00.000Z',
          updatedAt: '2025-12-31T00:00:00.000Z',
          deletedAt: null,
        },
      ]);
      tournamentRepository.countParticipants.mockResolvedValue(2);
      tournamentRepository.markStartingSoonNotified.mockResolvedValue({
        tournamentId: 't-2',
        title: 'Small',
        description: null,
        difficulty: 'easy',
        status: 'registration',
        prize: null,
        startAt: '2026-01-01T01:00:00.000Z',
        endAt: '2026-01-01T02:00:00.000Z',
        maxParticipants: 5,
        categoryId: null,
        ownerUserId: 'owner-1',
        createdAt: '2025-12-31T00:00:00.000Z',
        updatedAt: '2025-12-31T00:00:00.000Z',
        deletedAt: null,
      });
      tournamentRepository.listParticipants.mockResolvedValue({
        items: [
          { userId: 'u-1', username: 'u_1', registeredAt: '2025-12-30T00:00:00.000Z' },
          { userId: 'u-2', username: 'u_2', registeredAt: '2025-12-30T00:00:00.000Z' },
        ],
        total: 2,
      });

      await service.dispatchStartingSoonNotifications({
        windowStartIso,
        windowEndIso,
      });

      expect(tournamentOutbox.scheduleTournamentEvent).not.toHaveBeenCalled();
      expect(tournamentOutbox.scheduleTournamentEventsBatch).toHaveBeenCalledTimes(1);
    });

    it('skips the batch when markStartingSoonNotified returns null', async () => {
      tournamentRepository.listTournamentsStartingSoon.mockResolvedValue([
        {
          tournamentId: 't-3',
          title: 'Already notified',
          description: null,
          difficulty: 'easy',
          status: 'registration',
          prize: null,
          startAt: '2026-01-01T01:00:00.000Z',
          endAt: '2026-01-01T02:00:00.000Z',
          maxParticipants: 5,
          categoryId: null,
          ownerUserId: 'owner-1',
          createdAt: '2025-12-31T00:00:00.000Z',
          updatedAt: '2025-12-31T00:00:00.000Z',
          deletedAt: null,
        },
      ]);
      tournamentRepository.countParticipants.mockResolvedValue(2);
      tournamentRepository.listParticipants.mockResolvedValue({
        items: [
          { userId: 'u-1', username: 'u_1', registeredAt: '2025-12-30T00:00:00.000Z' },
          { userId: 'u-2', username: 'u_2', registeredAt: '2025-12-30T00:00:00.000Z' },
        ],
        total: 2,
      });
      tournamentRepository.markStartingSoonNotified.mockResolvedValue(null);

      const result = await service.dispatchStartingSoonNotifications({
        windowStartIso,
        windowEndIso,
      });

      expect(result).toBe(0);
      expect(tournamentOutbox.scheduleTournamentEventsBatch).not.toHaveBeenCalled();
    });
  });

  describe('finalizeDueTournaments', () => {
    it('queries listDueTournamentFinalizations and batches completed + won outbox events', async () => {
      const nowIso = '2026-01-01T03:00:00.000Z';
      tournamentRepository.listDueTournamentFinalizations
        .mockResolvedValueOnce([
          {
            tournamentId: 't-10',
            title: 'Finals',
            description: null,
            difficulty: 'hard',
            status: 'ongoing',
            prize: 'Trophy',
            startAt: '2026-01-01T01:00:00.000Z',
            endAt: '2026-01-01T02:00:00.000Z',
            maxParticipants: 50,
            categoryId: null,
            ownerUserId: 'owner-1',
            createdAt: '2025-12-31T00:00:00.000Z',
            updatedAt: '2025-12-31T00:00:00.000Z',
            deletedAt: null,
          },
        ])
        .mockResolvedValueOnce([]);
      tournamentRepository.markTournamentStatus.mockResolvedValue({
        tournamentId: 't-10',
        title: 'Finals',
        description: null,
        difficulty: 'hard',
        status: 'finished',
        prize: 'Trophy',
        startAt: '2026-01-01T01:00:00.000Z',
        endAt: '2026-01-01T02:00:00.000Z',
        maxParticipants: 50,
        categoryId: null,
        ownerUserId: 'owner-1',
        createdAt: '2025-12-31T00:00:00.000Z',
        updatedAt: '2025-12-31T00:00:00.000Z',
        deletedAt: null,
      });
      tournamentRepository.finalizeTournament.mockResolvedValue([
        { userId: 'u-1', rank: 1, totalParticipants: 2 },
        { userId: 'u-2', rank: 2, totalParticipants: 2 },
      ]);

      const finalized = await service.finalizeDueTournaments(nowIso);

      expect(finalized).toBe(1);
      expect(tournamentRepository.listDueTournamentFinalizations).toHaveBeenCalledWith({
        limit: 100,
        nowIso,
      });
      expect(tournamentOutbox.scheduleTournamentEventsBatch).toHaveBeenCalledTimes(1);
      const batch = tournamentOutbox.scheduleTournamentEventsBatch.mock.calls[0][0] as Array<{
        eventType: string;
      }>;
      expect(batch.map((e) => e.eventType)).toEqual([
        'tournament.completed',
        'tournament.won',
        'tournament.completed',
      ]);
    });
  });

  describe('openDueRounds', () => {
    it('always queries page 1 while mutating status so no rounds are skipped', async () => {
      const nowIso = '2026-01-01T01:00:00.000Z';
      const page1 = Array.from({ length: 100 }, (_, i) => ({
        roundId: `r-${i}`,
        tournamentId: 't-1',
        roundNumber: i + 1,
        name: `Round ${i + 1}`,
        description: null,
        quizVersionId: 'qv-1',
        startAt: '2026-01-01T00:55:00.000Z',
        endAt: '2026-01-01T01:55:00.000Z',
        durationMs: 60_000,
        status: 'pending' as const,
        isElimination: false,
        participantLimit: null,
        createdAt: '2025-12-31T00:00:00.000Z',
        updatedAt: '2025-12-31T00:00:00.000Z',
      }));
      const page2 = [{ ...page1[0], roundId: 'r-100', roundNumber: 101 }];

      tournamentRepository.listDueRoundOpens
        .mockResolvedValueOnce({ items: page1, total: 101 })
        .mockResolvedValueOnce({ items: page2, total: 1 });
      tournamentRepository.markRoundStatus.mockResolvedValue(page1[0]);

      const opened = await service.openDueRounds(nowIso);

      expect(opened).toBe(101);
      expect(tournamentRepository.listDueRoundOpens).toHaveBeenNthCalledWith(1, {
        page: 1,
        limit: 100,
        nowIso,
      });
      expect(tournamentRepository.listDueRoundOpens).toHaveBeenNthCalledWith(2, {
        page: 1,
        limit: 100,
        nowIso,
      });
    });
  });
});
