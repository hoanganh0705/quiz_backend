import { VipRequiredCollectionLimitError } from '@/modules/vip/domain/errors/vip-domain.errors';
import { PLAN_LIMITS } from '@/modules/vip/vip.constants';

import { BookmarkCommandService } from './bookmark-command.service';

import type { PinoLogger } from 'nestjs-pino';
import type { JwtPayload } from '@/common/guards/jwt.guard';
import type { EntitlementService } from '@/modules/vip/application/entitlement.service';
import type { BookmarkDomainEventBusPort } from './events/bookmark-domain-event-bus.port';
import type { BookmarkCollectionRepositoryPort } from './ports/bookmark-collection-repository.port';
import type { BookmarkRepositoryPort } from './ports/bookmark-repository.port';

const makeLogger = (): PinoLogger =>
  ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }) as unknown as PinoLogger;

describe('BookmarkCommandService — VIP collection cap', () => {
  const user: JwtPayload = { sub: 'user-1', role: 'user' };

  const makeService = (params: { tier: 'free' | 'vip'; existingCollectionCount: number }) => {
    const collectionRepository = {
      getCollectionById: jest.fn(),
      listCollectionsByUser: jest.fn(),
      countCollectionsByUser: jest.fn().mockResolvedValue(params.existingCollectionCount),
      createCollection: jest.fn().mockResolvedValue({
        collectionId: 'col-new',
        userId: user.sub,
        name: 'Study Deck',
        description: null,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      }),
      updateCollection: jest.fn(),
      deleteCollection: jest.fn(),
    } as unknown as BookmarkCollectionRepositoryPort & {
      countCollectionsByUser: jest.Mock;
      createCollection: jest.Mock;
    };

    const entitlementService = {
      getUserEntitlement: jest.fn().mockResolvedValue({
        tier: params.tier,
        isVip: params.tier === 'vip',
        vipExpiresAt: params.tier === 'vip' ? '2026-07-01T00:00:00.000Z' : null,
        daysRemaining: params.tier === 'vip' ? 30 : 0,
        limits: PLAN_LIMITS[params.tier],
      }),
    } as unknown as EntitlementService;

    const service = new BookmarkCommandService(
      {} as BookmarkRepositoryPort,
      collectionRepository,
      { getActiveQuizRecordById: jest.fn() },
      { publish: jest.fn() } as unknown as BookmarkDomainEventBusPort,
      makeLogger(),
      entitlementService,
    );

    return { service, collectionRepository };
  };

  it('allows free users to create up to 3 bookmark collections', async () => {
    const { service, collectionRepository } = makeService({
      tier: 'free',
      existingCollectionCount: 2,
    });

    const created = await service.createCollection(user, 'Study Deck', null);

    expect(created.collectionId).toBe('col-new');
    expect(collectionRepository.createCollection).toHaveBeenCalledTimes(1);
  });

  it('rejects a 4th bookmark collection for free users with VipRequiredCollectionLimitError', async () => {
    const { service, collectionRepository } = makeService({
      tier: 'free',
      existingCollectionCount: 3,
    });

    await expect(service.createCollection(user, 'Fourth Deck', null)).rejects.toThrow(
      VipRequiredCollectionLimitError,
    );
    expect(collectionRepository.createCollection).not.toHaveBeenCalled();
  });

  it('allows VIP users to create unlimited bookmark collections without counting cap', async () => {
    const { service, collectionRepository } = makeService({
      tier: 'vip',
      existingCollectionCount: 15,
    });

    const created = await service.createCollection(user, 'Deck #16', null);

    expect(created.collectionId).toBe('col-new');
    expect(collectionRepository.countCollectionsByUser).not.toHaveBeenCalled();
    expect(collectionRepository.createCollection).toHaveBeenCalledTimes(1);
  });
});
