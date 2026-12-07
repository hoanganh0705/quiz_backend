import { CategoryEventBootstrapService } from './category-event-bootstrap.service';
import { CategoryDomainEventBus } from './domain/events/category-domain.event-bus';

import type { PinoLogger } from 'nestjs-pino';
import type { QuizAnalyticsPort } from '@/modules/quiz/domain/analytics';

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

describe('CategoryEventBootstrapService', () => {
  it('invalidates category analytics when CategoryDomainEventBus emits updated/deleted/restored', () => {
    const logger = makeLogger();
    const bus = new CategoryDomainEventBus(logger);
    const quizAnalytics = {
      invalidateCategoryAnalytics: jest.fn(async () => undefined),
    } as unknown as QuizAnalyticsPort;

    const bootstrap = new CategoryEventBootstrapService(bus, quizAnalytics, logger);
    bootstrap.onModuleInit();

    bus.emitCategoryCreated({ categoryId: 'cat-1', slug: 's', nowIso: '2026-06-05T00:00:00.000Z' });
    expect(quizAnalytics.invalidateCategoryAnalytics).not.toHaveBeenCalled();

    bus.emitCategoryUpdated({ categoryId: 'cat-1', slug: 's', nowIso: '2026-06-05T00:00:00.000Z' });
    bus.emitCategoryDeleted({ categoryId: 'cat-2', slug: 's', nowIso: '2026-06-05T00:00:00.000Z' });
    bus.emitCategoryRestored({
      categoryId: 'cat-3',
      slug: 's',
      nowIso: '2026-06-05T00:00:00.000Z',
    });

    expect(quizAnalytics.invalidateCategoryAnalytics).toHaveBeenCalledTimes(3);
    expect(quizAnalytics.invalidateCategoryAnalytics).toHaveBeenNthCalledWith(1, 'cat-1');
    expect(quizAnalytics.invalidateCategoryAnalytics).toHaveBeenNthCalledWith(2, 'cat-2');
    expect(quizAnalytics.invalidateCategoryAnalytics).toHaveBeenNthCalledWith(3, 'cat-3');

    bootstrap.onModuleDestroy();
    bus.emitCategoryUpdated({ categoryId: 'cat-4', slug: 's', nowIso: '2026-06-05T00:00:00.000Z' });
    expect(quizAnalytics.invalidateCategoryAnalytics).toHaveBeenCalledTimes(3);
  });

  it('logs async rejection from invalidateCategoryAnalytics instead of throwing unhandled', async () => {
    const logger = makeLogger();
    const bus = new CategoryDomainEventBus(logger);
    const quizAnalytics = {
      invalidateCategoryAnalytics: jest.fn(async () => {
        throw new Error('redis down');
      }),
    } as unknown as QuizAnalyticsPort;

    const bootstrap = new CategoryEventBootstrapService(bus, quizAnalytics, logger);
    bootstrap.onModuleInit();

    bus.emitCategoryUpdated({ categoryId: 'cat-1', slug: 's', nowIso: '2026-06-05T00:00:00.000Z' });
    await new Promise((resolve) => setImmediate(resolve));

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'category_event_bootstrap_handler_failed',
        type: 'CategoryUpdatedEvent',
        categoryId: 'cat-1',
        error: 'redis down',
      }),
    );

    bootstrap.onModuleDestroy();
  });
});
