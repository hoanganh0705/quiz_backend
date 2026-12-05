/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { BullmqTournamentEventBusService } from './bullmq-tournament-event-bus.service';
import { TournamentWonEvent } from '../../domain/events';
import { DEFAULT_BULLMQ_JOB_OPTIONS } from '@/core/queues/bullmq.config';

type AnyQueue = { add: jest.Mock; close: jest.Mock };

function makeLogger(): any {
  return {
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };
}

describe('BullmqTournamentEventBusService (BullMQ + subscriber dispatch)', () => {
  it('enqueues serialized events onto BullMQ on publish', async () => {
    const queue: AnyQueue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }), close: jest.fn() };
    const service = new BullmqTournamentEventBusService(queue as any, makeLogger());

    const now = new Date();
    const event = new TournamentWonEvent('u-1', 't-1', 'Weekly Cup', 'Trivia', 1, 'badge', now);
    await service.publish(event);

    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'tournament.won',
      expect.objectContaining({
        eventType: 'tournament.won',
        userId: 'u-1',
        tournamentId: 't-1',
        tournamentTitle: 'Weekly Cup',
        categoryTitle: 'Trivia',
        rank: 1,
        prize: 'badge',
        timestamp: now.toISOString(),
      }),
      DEFAULT_BULLMQ_JOB_OPTIONS,
    );
  });

  it('falls back to in-process dispatch when BullMQ enqueue fails', async () => {
    const queue: AnyQueue = {
      add: jest.fn().mockRejectedValue(new Error('redis down')),
      close: jest.fn(),
    };
    const logger = makeLogger();
    const service = new BullmqTournamentEventBusService(queue as any, logger);
    const handler = jest.fn();
    service.subscribe(handler);

    const event = new TournamentWonEvent(
      'u-1',
      't-1',
      'Weekly Cup',
      'Trivia',
      1,
      'badge',
      new Date(),
    );
    await service.publish(event);

    expect(logger.warn).toHaveBeenCalled();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(event);
  });

  it('dispatches to registered subscribers and respects unsubscribe', async () => {
    const queue: AnyQueue = { add: jest.fn(), close: jest.fn() };
    const service = new BullmqTournamentEventBusService(queue as any, makeLogger());
    const handler = jest.fn();
    const unsubscribe = service.subscribe(handler);

    const event = new TournamentWonEvent(
      'u-1',
      't-1',
      'Weekly Cup',
      'Trivia',
      1,
      'badge',
      new Date(),
    );
    await service.dispatchToSubscribers(event);
    expect(handler).toHaveBeenCalledTimes(1);

    unsubscribe();
    await service.dispatchToSubscribers(event);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('catches and logs subscriber failure without throwing', async () => {
    const queue: AnyQueue = { add: jest.fn(), close: jest.fn() };
    const logger = makeLogger();
    const service = new BullmqTournamentEventBusService(queue as any, logger);
    const handler = jest.fn().mockRejectedValue(new Error('handler failed'));
    service.subscribe(handler);

    const event = new TournamentWonEvent(
      'u-1',
      't-1',
      'Weekly Cup',
      'Trivia',
      1,
      'badge',
      new Date(),
    );

    await expect(service.dispatchToSubscribers(event)).resolves.not.toThrow();
    expect(logger.error).toHaveBeenCalled();
  });

  it('closes the BullMQ queue on module destroy', async () => {
    const queue: AnyQueue = { add: jest.fn(), close: jest.fn().mockResolvedValue(undefined) };
    const service = new BullmqTournamentEventBusService(queue as any, makeLogger());

    await service.onModuleDestroy();

    expect(queue.close).toHaveBeenCalledTimes(1);
  });
});
