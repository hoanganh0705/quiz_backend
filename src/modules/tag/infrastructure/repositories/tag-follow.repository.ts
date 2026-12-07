import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import { notDeleted } from '@/common/database/soft-delete.helper';
import { DRIZZLE } from '@/core/database/drizzle.constants';
import type { DrizzleDB } from '@/core/database/database.module';
import { tags, tagFollows } from '@/core/database/schema';
import type { TagFollowRepositoryPort } from '../../domain/ports/tag-follow-repository.port';
import type {
  FollowResult,
  TagUnfollowResult,
  FollowedTagRow,
} from '../../domain/ports/tag-repository.types';

@Injectable()
export class TagFollowRepository implements TagFollowRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async followTag(params: {
    userId: string;
    tagId: string;
    nowIso: string;
  }): Promise<FollowResult> {
    const { userId, tagId, nowIso } = params;

    const [existingActiveFollow] = await this.db
      .select({ followId: tagFollows.followId })
      .from(tagFollows)
      .where(
        and(
          eq(tagFollows.userId, userId),
          eq(tagFollows.tagId, tagId),
          notDeleted(tagFollows.deletedAt),
        ),
      )
      .limit(1);

    if (existingActiveFollow) {
      return { followId: existingActiveFollow.followId, isNew: false };
    }

    // Restore a soft-deleted follow row if one exists, refreshing createdAt so re-followed tags sort first.
    const [restored] = await this.db
      .update(tagFollows)
      .set({ deletedAt: null, createdAt: nowIso })
      .where(
        and(
          eq(tagFollows.userId, userId),
          eq(tagFollows.tagId, tagId),
          sql`${tagFollows.deletedAt} IS NOT NULL`,
        ),
      )
      .returning({ followId: tagFollows.followId });

    if (restored) {
      return { followId: restored.followId, isNew: true };
    }

    const [newFollow] = await this.db
      .insert(tagFollows)
      .values({
        userId,
        tagId,
        createdAt: nowIso,
      })
      .onConflictDoNothing({
        target: [tagFollows.userId, tagFollows.tagId],
        where: sql`deleted_at IS NULL`,
      })
      .returning({ followId: tagFollows.followId });

    if (newFollow) {
      return { followId: newFollow.followId, isNew: true };
    }

    const [concurrentActive] = await this.db
      .select({ followId: tagFollows.followId })
      .from(tagFollows)
      .where(
        and(
          eq(tagFollows.userId, userId),
          eq(tagFollows.tagId, tagId),
          notDeleted(tagFollows.deletedAt),
        ),
      )
      .limit(1);

    return { followId: concurrentActive.followId, isNew: false };
  }

  async unfollowTag(params: {
    userId: string;
    tagId: string;
    nowIso: string;
  }): Promise<TagUnfollowResult> {
    const { userId, tagId, nowIso } = params;

    const [row] = await this.db
      .update(tagFollows)
      .set({ deletedAt: nowIso })
      .where(
        and(
          eq(tagFollows.userId, userId),
          eq(tagFollows.tagId, tagId),
          notDeleted(tagFollows.deletedAt),
        ),
      )
      .returning({ followId: tagFollows.followId });

    return { unfollowed: Boolean(row) };
  }

  async listFollowedTags(params: {
    userId: string;
    limit: number;
    cursor?: { followedAt: string; followId: string } | null;
  }): Promise<FollowedTagRow[]> {
    const { userId, limit, cursor } = params;

    const cursorCondition = cursor
      ? or(
          sql`${tagFollows.createdAt} < ${cursor.followedAt}`,
          and(
            eq(tagFollows.createdAt, cursor.followedAt),
            sql`${tagFollows.followId} < ${cursor.followId}`,
          ),
        )
      : undefined;

    const baseCondition = and(
      eq(tagFollows.userId, userId),
      notDeleted(tagFollows.deletedAt),
      notDeleted(tags.deletedAt),
    );

    const whereClause = cursorCondition ? and(baseCondition, cursorCondition) : baseCondition;

    const rows = await this.db
      .select({
        tagId: tags.tagId,
        name: tags.name,
        slug: tags.slug,
        createdAt: tags.createdAt,
        updatedAt: tags.updatedAt,
        followId: tagFollows.followId,
        followedAt: tagFollows.createdAt,
      })
      .from(tagFollows)
      .innerJoin(tags, eq(tagFollows.tagId, tags.tagId))
      .where(whereClause)
      .orderBy(desc(tagFollows.createdAt), desc(tagFollows.followId))
      .limit(limit + 1);

    return rows;
  }
}
