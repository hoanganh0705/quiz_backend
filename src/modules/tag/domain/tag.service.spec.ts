import { BadRequestException } from '@nestjs/common';

import { TagRankingCache } from '../infrastructure/cache/tag-ranking-cache.service';
import { TagRepositoryConstraintError } from '../infrastructure/repositories/tag.repository.errors';
import { TagNameConflictError, TagNotFoundError, TagSlugConflictError } from './errors';
import { TagDomainService } from './tag.service';

import type { PinoLogger } from 'nestjs-pino';
import type { CacheProvider } from '@/common/ports/cache.provider';
import type {
  TagDomainEventBusPort,
  TagFollowRepositoryPort,
  TagRankingRepositoryPort,
  TagRepositoryPort,
  TagRow,
} from './ports';
import type { CreateTagCommand, UpdateTagCommand } from './types/tag-commands';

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

function makeCacheProvider() {
  const store = new Map<string, string>();
  return {
    get: jest.fn(async (key: string) => store.get(key) ?? null),
    set: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    getOrSetWithStampedeProtection: jest.fn(
      async (_key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
    ),
    incrementCounterWithInitialTtlSeconds: jest.fn().mockResolvedValue(1),
  };
}

function makeRankingCache() {
  const cacheProvider = makeCacheProvider();
  const rankingCache = new TagRankingCache(cacheProvider as unknown as CacheProvider, makeLogger());
  return { cache: cacheProvider, rankingCache };
}

interface BusFake extends TagDomainEventBusPort {
  subscribe: jest.Mock;
  emitTagCreated: jest.Mock;
  emitTagUpdated: jest.Mock;
  emitTagDeleted: jest.Mock;
  emitTagRestored: jest.Mock;
  emitTagFollowed: jest.Mock;
  emitTagUnfollowed: jest.Mock;
}

function makeBus(): BusFake {
  return {
    subscribe: jest.fn(() => () => undefined),
    emitTagCreated: jest.fn(),
    emitTagUpdated: jest.fn(),
    emitTagDeleted: jest.fn(),
    emitTagRestored: jest.fn(),
    emitTagFollowed: jest.fn(),
    emitTagUnfollowed: jest.fn(),
  };
}

const baseCreateCommand: CreateTagCommand = { name: 'Math', slug: 'math' };
const baseUpdateCommand: UpdateTagCommand = { name: 'Mathematics' };

describe('TagDomainService — ranking cache version bumps', () => {
  it('createTag bumps the version after the event is emitted', async () => {
    const { cache, rankingCache } = makeRankingCache();
    cache.get.mockResolvedValueOnce(null);
    const bus = makeBus();
    const service = new TagDomainService(
      {
        findById: jest.fn(),
        create: jest.fn(async ({ slug }: { slug: string }) => ({
          tagId: 'tag-1',
          name: 'Math',
          slug,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        })),
      } as unknown as TagRepositoryPort,
      {
        followTag: jest.fn(),
        unfollowTag: jest.fn(),
        listFollowedTags: jest.fn(),
      },
      {
        findRelatedBySlug: jest.fn(),
        getPopularTags: jest.fn(),
        getTrendingTags: jest.fn(),
      },
      bus,
      rankingCache,
      makeLogger(),
    );

    await service.createTag(baseCreateCommand);

    expect(bus.emitTagCreated).toHaveBeenCalledTimes(1);
    const incrCalls = cache.incrementCounterWithInitialTtlSeconds.mock.calls;
    expect(incrCalls).toHaveLength(1);
    expect(incrCalls[0][0]).toBe('tag:ranking:version');
  });

  it('updateTag bumps the version after the event is emitted', async () => {
    const { cache, rankingCache } = makeRankingCache();
    cache.get.mockResolvedValueOnce('4');
    const bus = makeBus();
    const service = new TagDomainService(
      {
        findById: jest.fn(),
        update: jest.fn(
          async ({
            tagId,
          }: {
            tagId: string;
            patch: unknown;
            nowIso: string;
          }): Promise<TagRow> => ({
            tagId,
            name: 'Mathematics',
            slug: 'math',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-02T00:00:00.000Z',
          }),
        ),
      } as unknown as TagRepositoryPort,
      {
        followTag: jest.fn(),
        unfollowTag: jest.fn(),
        listFollowedTags: jest.fn(),
      },
      {
        findRelatedBySlug: jest.fn(),
        getPopularTags: jest.fn(),
        getTrendingTags: jest.fn(),
      },
      bus,
      rankingCache,
      makeLogger(),
    );

    await service.updateTag('tag-1', baseUpdateCommand);

    expect(bus.emitTagUpdated).toHaveBeenCalledTimes(1);
    const incrCalls = cache.incrementCounterWithInitialTtlSeconds.mock.calls;
    expect(incrCalls).toHaveLength(1);
    expect(incrCalls[0][0]).toBe('tag:ranking:version');
  });

  it('deleteTag still bumps the version (regression guard)', async () => {
    const { cache, rankingCache } = makeRankingCache();
    cache.get.mockResolvedValueOnce(null);
    const bus = makeBus();
    const service = new TagDomainService(
      {
        findById: jest.fn(),
        softDelete: jest.fn(async () => true),
      } as unknown as TagRepositoryPort,
      {
        followTag: jest.fn(),
        unfollowTag: jest.fn(),
        listFollowedTags: jest.fn(),
      },
      {
        findRelatedBySlug: jest.fn(),
        getPopularTags: jest.fn(),
        getTrendingTags: jest.fn(),
      },
      bus,
      rankingCache,
      makeLogger(),
    );

    await service.deleteTag('tag-1');

    expect(bus.emitTagDeleted).toHaveBeenCalledTimes(1);
    expect(cache.incrementCounterWithInitialTtlSeconds.mock.calls[0][0]).toBe(
      'tag:ranking:version',
    );
  });

  it('getPopularTags uses a versioned cache key with stampede protection', async () => {
    const { cache, rankingCache } = makeRankingCache();
    const rows = [{ slug: 'math', count: 5 }];
    const tagRankingRepository = {
      findRelatedBySlug: jest.fn(),
      getPopularTags: jest.fn(async () => rows),
      getTrendingTags: jest.fn(),
    } as unknown as TagRankingRepositoryPort;
    const bus = makeBus();
    const service = new TagDomainService(
      {} as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      tagRankingRepository,
      bus,
      rankingCache,
      makeLogger(),
    );

    await service.getPopularTags({ limit: 20 });

    expect(cache.getOrSetWithStampedeProtection).toHaveBeenCalledWith(
      'tag:ranking:popular:20:v0',
      600_000,
      expect.any(Function),
      5_000,
      50,
      10,
    );
  });

  it('getPopularTags reads via cache and writes through on miss', async () => {
    const { cache, rankingCache } = makeRankingCache();
    cache.getOrSetWithStampedeProtection.mockImplementation(
      async (_key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
    );
    const rows = [{ slug: 'math', count: 5 }];
    const tagRankingRepository = {
      findRelatedBySlug: jest.fn(),
      getPopularTags: jest.fn(async () => rows),
      getTrendingTags: jest.fn(),
    } as unknown as TagRankingRepositoryPort;
    const service = new TagDomainService(
      {} as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      tagRankingRepository,
      makeBus(),
      rankingCache,
      makeLogger(),
    );

    const result = await service.getPopularTags({ limit: 10 });

    expect(result).toEqual(rows);
    expect(tagRankingRepository.getPopularTags).toHaveBeenCalledTimes(1);
  });

  it('propagates error when cache completely fails', async () => {
    const { cache, rankingCache } = makeRankingCache();
    cache.getOrSetWithStampedeProtection.mockRejectedValue(new Error('redis completely down'));
    const tagRankingRepository = {
      findRelatedBySlug: jest.fn(),
      getPopularTags: jest.fn(),
      getTrendingTags: jest.fn(),
    } as unknown as TagRankingRepositoryPort;
    const service = new TagDomainService(
      {} as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      tagRankingRepository,
      makeBus(),
      rankingCache,
      makeLogger(),
    );

    await expect(service.getPopularTags({ limit: 10 })).rejects.toThrow('redis completely down');
  });

  it('maps name_conflict and slug_conflict repository errors to distinct domain errors', async () => {
    const { rankingCache } = makeRankingCache();
    const createMock = jest
      .fn()
      .mockRejectedValueOnce(new TagRepositoryConstraintError('name_conflict'))
      .mockRejectedValueOnce(new TagRepositoryConstraintError('slug_conflict'));

    const service = new TagDomainService(
      { create: createMock } as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      {} as unknown as TagRankingRepositoryPort,
      makeBus(),
      rankingCache,
      makeLogger(),
    );

    await expect(service.createTag(baseCreateCommand)).rejects.toBeInstanceOf(TagNameConflictError);
    await expect(service.createTag(baseCreateCommand)).rejects.toBeInstanceOf(TagSlugConflictError);
  });

  it('throws TagNotFoundError when deleteTag softDelete returns false', async () => {
    const { rankingCache } = makeRankingCache();
    const service = new TagDomainService(
      { softDelete: jest.fn(async () => false) } as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      {} as unknown as TagRankingRepositoryPort,
      makeBus(),
      rankingCache,
      makeLogger(),
    );

    await expect(service.deleteTag('missing-tag')).rejects.toBeInstanceOf(TagNotFoundError);
  });

  it('throws BadRequestException for invalid tag slug', async () => {
    const { rankingCache } = makeRankingCache();
    const service = new TagDomainService(
      {} as unknown as TagRepositoryPort,
      {} as unknown as TagFollowRepositoryPort,
      {} as unknown as TagRankingRepositoryPort,
      makeBus(),
      rankingCache,
      makeLogger(),
    );

    await expect(service.getTagBySlug('BAD_SLUG!')).rejects.toBeInstanceOf(BadRequestException);
  });
});
