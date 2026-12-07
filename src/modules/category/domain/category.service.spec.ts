import { BadRequestException } from '@nestjs/common';

import { CategoryDomainService } from './category.service';
import { CategoryNotFoundError } from './errors';

import type { PinoLogger } from 'nestjs-pino';
import type { CategoryRankingCache } from '../infrastructure/cache/category-ranking-cache.service';
import type {
  CategoryDomainEventBusPort,
  CategoryFollowRepositoryPort,
  CategoryRankingRepositoryPort,
  CategoryRepositoryPort,
  CategoryRow,
} from './ports';

const SAMPLE_CATEGORY: CategoryRow = {
  categoryId: '0192f4d8-aaaa-7000-8000-000000000001',
  name: 'Science',
  description: 'Science quizzes',
  slug: 'science',
  imageUrl: null,
  createdAt: '2026-06-05T00:00:00.000Z',
  updatedAt: '2026-06-05T00:00:00.000Z',
};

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

function makeDeps() {
  const categoryRepository = {
    findById: jest.fn(async (): Promise<CategoryRow | null> => SAMPLE_CATEGORY),
    findByIdIncludingDeleted: jest.fn(async () => ({ ...SAMPLE_CATEGORY, deletedAt: null })),
    findBySlug: jest.fn(async () => SAMPLE_CATEGORY),
    findMany: jest.fn(async () => [SAMPLE_CATEGORY]),
    create: jest.fn(async () => SAMPLE_CATEGORY),
    update: jest.fn(async () => SAMPLE_CATEGORY),
    softDelete: jest.fn(async () => true),
    restore: jest.fn(async () => SAMPLE_CATEGORY),
  } satisfies CategoryRepositoryPort;

  const categoryFollowRepository = {
    follow: jest.fn(async () => ({
      followId: '0192f4d8-bbbb-7000-8000-000000000001',
      userId: 'user-1',
      categoryId: SAMPLE_CATEGORY.categoryId,
      createdAt: '2026-06-05T00:00:00.000Z',
    })),
    unfollow: jest.fn(async () => undefined),
    listFollowedCategories: jest.fn(async () => []),
  } satisfies CategoryFollowRepositoryPort;

  const categoryRankingRepository = {
    findRelatedBySlug: jest.fn(async () => []),
    getPopularCategories: jest.fn(async () => []),
    getTrendingCategories: jest.fn(async () => []),
  } satisfies CategoryRankingRepositoryPort;

  const eventBus = {
    subscribe: jest.fn(() => () => undefined),
    emitCategoryCreated: jest.fn(),
    emitCategoryUpdated: jest.fn(),
    emitCategoryDeleted: jest.fn(),
    emitCategoryRestored: jest.fn(),
  } satisfies CategoryDomainEventBusPort;

  const rankingCache = {
    getOrSetPopular: jest.fn(async (_limit: number, fetcher: () => Promise<unknown>) => fetcher()),
    getOrSetTrending: jest.fn(async (_limit: number, fetcher: () => Promise<unknown>) => fetcher()),
    invalidateAll: jest.fn(async () => undefined),
  };

  const service = new CategoryDomainService(
    categoryRepository,
    categoryFollowRepository,
    categoryRankingRepository,
    eventBus,
    rankingCache as unknown as CategoryRankingCache,
    makeLogger(),
  );

  return {
    service,
    categoryRepository,
    categoryFollowRepository,
    categoryRankingRepository,
    eventBus,
    rankingCache,
  };
}

describe('CategoryDomainService', () => {
  it('invalidates ranking cache and emits event on createCategory', async () => {
    const { service, eventBus, rankingCache } = makeDeps();

    await service.createCategory({ name: 'Science' });

    expect(eventBus.emitCategoryCreated).toHaveBeenCalledTimes(1);
    expect(rankingCache.invalidateAll).toHaveBeenCalledTimes(1);
  });

  it('short-circuits empty PATCH without updating DB, emitting event, or invalidating cache', async () => {
    const { service, categoryRepository, eventBus, rankingCache } = makeDeps();

    const result = await service.updateCategory(SAMPLE_CATEGORY.categoryId, {
      name: undefined,
      description: undefined,
      slug: undefined,
      imageUrl: undefined,
    });

    expect(result).toStrictEqual(SAMPLE_CATEGORY);
    expect(categoryRepository.findById).toHaveBeenCalledWith(SAMPLE_CATEGORY.categoryId);
    expect(categoryRepository.update).not.toHaveBeenCalled();
    expect(eventBus.emitCategoryUpdated).not.toHaveBeenCalled();
    expect(rankingCache.invalidateAll).not.toHaveBeenCalled();
  });

  it('throws CategoryNotFoundError when deleting an already-deleted category', async () => {
    const { service, categoryRepository, eventBus, rankingCache } = makeDeps();
    categoryRepository.findById.mockResolvedValueOnce(null);

    await expect(service.deleteCategory(SAMPLE_CATEGORY.categoryId)).rejects.toBeInstanceOf(
      CategoryNotFoundError,
    );
    expect(categoryRepository.softDelete).not.toHaveBeenCalled();
    expect(eventBus.emitCategoryDeleted).not.toHaveBeenCalled();
    expect(rankingCache.invalidateAll).not.toHaveBeenCalled();
  });

  it('unfollowCategory is idempotent and does not throw when not following', async () => {
    const { service, categoryFollowRepository } = makeDeps();

    await expect(
      service.unfollowCategory('user-1', SAMPLE_CATEGORY.categoryId),
    ).resolves.toBeUndefined();
    expect(categoryFollowRepository.unfollow).toHaveBeenCalledTimes(1);
  });

  it('passes limit to CategoryRankingCache for popular and trending queries', async () => {
    const { service, rankingCache, categoryRankingRepository } = makeDeps();

    await service.getPopularCategories({ limit: 50 });
    await service.getTrendingCategories({ limit: 20 });

    expect(rankingCache.getOrSetPopular).toHaveBeenCalledWith(50, expect.any(Function));
    expect(rankingCache.getOrSetTrending).toHaveBeenCalledWith(20, expect.any(Function));
    expect(categoryRankingRepository.getPopularCategories).toHaveBeenCalledWith(50);
    expect(categoryRankingRepository.getTrendingCategories).toHaveBeenCalledWith(20);
  });

  it('throws BadRequestException (400) for invalid slug', async () => {
    const { service } = makeDeps();

    await expect(service.getCategoryBySlug('INVALID_SLUG!!')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
