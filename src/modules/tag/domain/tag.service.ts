import { Inject, Injectable } from '@nestjs/common';

import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';

import { hasOwn } from '@/common/utils/object.util';
import { buildSlug, normalizeSlugOrThrow } from '@/common/utils/slug.util';

import { TagRankingCache } from '../infrastructure/cache/tag-ranking-cache.service';
import { TagRepositoryConstraintError } from '../infrastructure/repositories/tag.repository.errors';
import { TAG_SLUG_EMPTY_MESSAGE, TAG_SLUG_INVALID_MESSAGE } from '../tag.constants';
import {
  TagAlreadyActiveError,
  TagNameConflictError,
  TagNotFoundError,
  TagRestoreInvariantError,
  TagSlugConflictError,
} from './errors';
import {
  TagCreatedEvent,
  TagDeletedEvent,
  TagFollowedEvent,
  TagRestoredEvent,
  TagUnfollowedEvent,
  TagUpdatedEvent,
} from './events/tag-domain.events';
import {
  TAG_DOMAIN_EVENT_BUS,
  TAG_FOLLOW_REPOSITORY_PORT,
  TAG_RANKING_REPOSITORY_PORT,
  TAG_REPOSITORY_PORT,
} from './ports';

import type {
  FollowedTagRow,
  RankedTagRow,
  TagDomainEventBusPort,
  TagFollowRepositoryPort,
  TagRankingRepositoryPort,
  TagRepositoryPort,
  TagRow,
} from './ports';
import type {
  CreateTagCommand,
  ListFollowedTagsQuery,
  ListTagsQuery,
  RelatedTagsQuery,
  TagRankingQuery,
  UpdateTagCommand,
} from './types/tag-commands';

const mapTagConstraintError = (error: unknown): never => {
  if (error instanceof TagRepositoryConstraintError) {
    if (error.constraint === 'name_conflict') {
      throw new TagNameConflictError();
    }
    throw new TagSlugConflictError();
  }
  throw error;
};

@Injectable()
export class TagDomainService {
  constructor(
    @Inject(TAG_REPOSITORY_PORT)
    private readonly tagRepository: TagRepositoryPort,
    @Inject(TAG_FOLLOW_REPOSITORY_PORT)
    private readonly tagFollowRepository: TagFollowRepositoryPort,
    @Inject(TAG_RANKING_REPOSITORY_PORT)
    private readonly tagRankingRepository: TagRankingRepositoryPort,
    @Inject(TAG_DOMAIN_EVENT_BUS)
    private readonly eventBus: TagDomainEventBusPort,
    private readonly tagRankingCache: TagRankingCache,
    @InjectPinoLogger(TagDomainService.name) private readonly logger: PinoLogger,
  ) {}

  private normalizeSlug(slug: string): string {
    return normalizeSlugOrThrow(slug, {
      emptyMessage: TAG_SLUG_EMPTY_MESSAGE,
      invalidMessage: TAG_SLUG_INVALID_MESSAGE,
    });
  }

  async listTags(query: ListTagsQuery): Promise<{
    items: TagRow[];
    limit: number;
    hasNextPage: boolean;
    nextCursor: Pick<TagRow, 'createdAt' | 'tagId'> | null;
  }> {
    const limit = query.limit ?? 10;
    const cursor = query.cursor ?? null;

    const rows = await this.tagRepository.findMany({ limit, cursor });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const lastItem = items.at(-1);

    return {
      items,
      limit,
      hasNextPage,
      nextCursor: hasNextPage && lastItem ? lastItem : null,
    };
  }

  async getTagById(tagId: string): Promise<TagRow> {
    const tag = await this.tagRepository.findById(tagId);

    if (!tag) {
      this.logger.warn({ event: 'tag_get_by_id_not_found', tagId });
      throw new TagNotFoundError();
    }

    return tag;
  }

  async getTagBySlug(slug: string): Promise<TagRow> {
    const normalizedSlug = this.normalizeSlug(slug);
    const tag = await this.tagRepository.findBySlug(normalizedSlug);

    if (!tag) {
      this.logger.warn({ event: 'tag_get_by_slug_not_found', slug: normalizedSlug });
      throw new TagNotFoundError();
    }

    return tag;
  }

  async getRelatedTags(slug: string, query: RelatedTagsQuery): Promise<TagRow[]> {
    const normalizedSlug = this.normalizeSlug(slug);
    const relatedTags = await this.tagRankingRepository.findRelatedBySlug({
      slug: normalizedSlug,
      limit: query.limit,
    });

    if (relatedTags.length === 0) {
      await this.getTagBySlug(normalizedSlug);
    }

    return relatedTags;
  }

  async createTag(payload: CreateTagCommand): Promise<TagRow> {
    const name = payload.name.trim();
    const slug = this.normalizeSlug(payload.slug ?? buildSlug(name));
    const nowIso = new Date().toISOString();

    let tag: TagRow;

    try {
      tag = await this.tagRepository.create({ name, slug, nowIso });
    } catch (error: unknown) {
      this.logger.error({
        event: 'tag_create_failed',
        name,
        slug,
        errorName: error instanceof Error ? error.name : 'UNKNOWN',
      });
      return mapTagConstraintError(error);
    }

    this.logger.info({ event: 'tag_created', tagId: tag.tagId, slug });
    this.eventBus.emitTagCreated(new TagCreatedEvent(tag.tagId, name, slug, nowIso));
    await this.tagRankingCache.invalidateAll();

    return tag;
  }

  async updateTag(tagId: string, payload: UpdateTagCommand): Promise<TagRow> {
    const patch: { name?: string; slug?: string } = {};

    if (hasOwn(payload, 'name') && typeof payload.name === 'string') {
      patch.name = payload.name.trim();
    }

    if (hasOwn(payload, 'slug') && typeof payload.slug === 'string') {
      patch.slug = this.normalizeSlug(payload.slug);
    }

    if (Object.keys(patch).length === 0) {
      return this.getTagById(tagId);
    }

    const nowIso = new Date().toISOString();
    let updated: TagRow | null;

    try {
      updated = await this.tagRepository.update({ tagId, patch, nowIso });
    } catch (error: unknown) {
      this.logger.error({
        event: 'tag_update_failed',
        tagId,
        errorName: error instanceof Error ? error.name : 'UNKNOWN',
      });
      return mapTagConstraintError(error);
    }

    if (!updated) {
      this.logger.warn({ event: 'tag_update_not_found', tagId });
      throw new TagNotFoundError();
    }

    this.logger.info({ event: 'tag_updated', tagId });
    this.eventBus.emitTagUpdated(new TagUpdatedEvent(tagId, nowIso));
    await this.tagRankingCache.invalidateAll();

    return updated;
  }

  async deleteTag(tagId: string): Promise<void> {
    const nowIso = new Date().toISOString();
    const deleted = await this.tagRepository.softDelete(tagId, nowIso);
    if (!deleted) {
      this.logger.warn({ event: 'tag_delete_not_found', tagId });
      throw new TagNotFoundError();
    }
    this.logger.info({ event: 'tag_deleted', tagId });
    this.eventBus.emitTagDeleted(new TagDeletedEvent(tagId, nowIso));
    await this.tagRankingCache.invalidateAll();
  }

  async restoreTag(tagId: string): Promise<TagRow> {
    const existing = await this.tagRepository.findByIdIncludingDeleted(tagId);

    if (!existing) {
      this.logger.warn({ event: 'tag_restore_not_found', tagId });
      throw new TagNotFoundError();
    }

    if (existing.deletedAt === null) {
      this.logger.warn({ event: 'tag_restore_already_active', tagId });
      throw new TagAlreadyActiveError();
    }

    const nowIso = new Date().toISOString();

    let restored: TagRow | null;

    try {
      restored = await this.tagRepository.restore(tagId, nowIso);
    } catch (error: unknown) {
      if (error instanceof TagRepositoryConstraintError) {
        this.logger.warn({
          event:
            error.constraint === 'name_conflict'
              ? 'tag_restore_name_conflict'
              : 'tag_restore_slug_conflict',
          tagId,
        });
      }
      return mapTagConstraintError(error);
    }

    if (!restored) {
      this.logger.error({ event: 'tag_restore_invariant_violation', tagId });
      throw new TagRestoreInvariantError();
    }

    this.logger.info({ event: 'tag_restored', tagId });
    this.eventBus.emitTagRestored(new TagRestoredEvent(tagId, nowIso));
    await this.tagRankingCache.invalidateAll();
    return restored;
  }

  async followTag(userId: string, tagId: string): Promise<void> {
    await this.getTagById(tagId);

    const nowIso = new Date().toISOString();
    const follow = await this.tagFollowRepository.followTag({ userId, tagId, nowIso });

    if (follow.isNew) {
      this.logger.info({
        event: 'tag_followed',
        userId,
        tagId,
        followId: follow.followId,
      });
      this.eventBus.emitTagFollowed(new TagFollowedEvent(userId, tagId, follow.followId, nowIso));
    }
  }

  async unfollowTag(userId: string, tagId: string): Promise<boolean> {
    const nowIso = new Date().toISOString();
    const result = await this.tagFollowRepository.unfollowTag({ userId, tagId, nowIso });
    this.logger.info({ event: 'tag_unfollowed', userId, tagId, unfollowed: result.unfollowed });
    if (result.unfollowed) {
      this.eventBus.emitTagUnfollowed(new TagUnfollowedEvent(userId, tagId, nowIso));
    }
    return result.unfollowed;
  }

  async listFollowedTags(
    userId: string,
    query: ListFollowedTagsQuery,
  ): Promise<{
    items: FollowedTagRow[];
    limit: number;
    hasNextPage: boolean;
    nextCursor: { followedAt: string; followId: string } | null;
  }> {
    const limit = query.limit ?? 10;
    const cursor = query.cursor ?? null;

    const rows = await this.tagFollowRepository.listFollowedTags({
      userId,
      limit,
      cursor,
    });

    const hasNextPage = rows.length > limit;
    const items = hasNextPage ? rows.slice(0, limit) : rows;
    const lastItem = items.at(-1);

    return {
      items,
      limit,
      hasNextPage,
      nextCursor: hasNextPage && lastItem ? lastItem : null,
    };
  }

  async getPopularTags(query: TagRankingQuery): Promise<RankedTagRow[]> {
    const limit = query.limit ?? 10;
    return this.tagRankingCache.getOrSetPopular(limit, () =>
      this.tagRankingRepository.getPopularTags(limit),
    );
  }

  async getTrendingTags(query: TagRankingQuery): Promise<RankedTagRow[]> {
    const limit = query.limit ?? 10;
    return this.tagRankingCache.getOrSetTrending(limit, () =>
      this.tagRankingRepository.getTrendingTags(limit),
    );
  }
}
