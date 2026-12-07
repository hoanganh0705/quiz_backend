import { Inject, Injectable } from '@nestjs/common';

import { and, asc, desc, eq, isNotNull, ne, sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { categories, quizzes, quizStats, quizTags } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';

import type { DrizzleDB } from '@/core/database/database.module';
import type { CategoryRankingRepositoryPort } from '../../domain/ports/category-ranking-repository.port';
import type { CategoryRow, RankedCategoryRow } from '../../domain/ports/category-repository.types';

const CATEGORY_COLUMNS = {
  categoryId: categories.categoryId,
  name: categories.name,
  description: categories.description,
  slug: categories.slug,
  imageUrl: categories.imageUrl,
  createdAt: categories.createdAt,
  updatedAt: categories.updatedAt,
};

@Injectable()
export class CategoryRankingRepository implements CategoryRankingRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findRelatedBySlug(params: { slug: string; limit: number }): Promise<CategoryRow[]> {
    const { slug, limit } = params;

    const sourceCategory = this.db.$with('source_category').as(
      this.db
        .select({ categoryId: categories.categoryId })
        .from(categories)
        .where(and(eq(categories.slug, slug), notDeleted(categories.deletedAt)))
        .limit(1),
    );

    const sourceTagIds = this.db.$with('source_tag_ids').as(
      this.db
        .selectDistinct({ tagId: quizTags.tagId })
        .from(quizTags)
        .innerJoin(quizzes, eq(quizzes.quizId, quizTags.quizId))
        .innerJoin(sourceCategory, eq(quizzes.categoryId, sourceCategory.categoryId))
        .where(
          and(
            notDeleted(quizzes.deletedAt),
            eq(quizzes.isHidden, false),
            isNotNull(quizzes.publishedVersionId),
          ),
        ),
    );

    const rows = await this.db
      .with(sourceCategory, sourceTagIds)
      .select(CATEGORY_COLUMNS)
      .from(categories)
      .innerJoin(quizzes, eq(quizzes.categoryId, categories.categoryId))
      .innerJoin(quizTags, eq(quizTags.quizId, quizzes.quizId))
      .innerJoin(sourceTagIds, eq(sourceTagIds.tagId, quizTags.tagId))
      .where(
        and(
          notDeleted(categories.deletedAt),
          ne(categories.slug, slug),
          notDeleted(quizzes.deletedAt),
          eq(quizzes.isHidden, false),
          isNotNull(quizzes.publishedVersionId),
        ),
      )
      .groupBy(
        categories.categoryId,
        categories.name,
        categories.description,
        categories.slug,
        categories.imageUrl,
        categories.createdAt,
        categories.updatedAt,
      )
      .orderBy(
        desc(sql<number>`COUNT(DISTINCT ${quizTags.tagId})`),
        desc(sql<number>`COUNT(DISTINCT ${quizzes.quizId})`),
        asc(categories.name),
        asc(categories.categoryId),
      )
      .limit(limit);

    return rows;
  }

  async getPopularCategories(limit: number): Promise<RankedCategoryRow[]> {
    return this.getRankedCategories('popularity_score', limit);
  }

  async getTrendingCategories(limit: number): Promise<RankedCategoryRow[]> {
    return this.getRankedCategories('trending_score', limit);
  }

  private async getRankedCategories(
    scoreColumn: 'popularity_score' | 'trending_score',
    limit: number,
  ): Promise<RankedCategoryRow[]> {
    const scoreCol =
      scoreColumn === 'popularity_score' ? quizStats.popularityScore : quizStats.trendingScore;

    const rows = await this.db
      .select({
        categoryId: categories.categoryId,
        name: categories.name,
        description: categories.description,
        slug: categories.slug,
        imageUrl: categories.imageUrl,
        createdAt: categories.createdAt,
        updatedAt: categories.updatedAt,
        totalScore: sql<string>`COALESCE(SUM(${scoreCol}), 0)`,
        totalAttempts: sql<string>`COALESCE(SUM(${quizStats.totalAttempts}), 0)`,
      })
      .from(categories)
      .leftJoin(
        quizzes,
        and(
          eq(quizzes.categoryId, categories.categoryId),
          notDeleted(quizzes.deletedAt),
          eq(quizzes.isHidden, false),
          isNotNull(quizzes.publishedVersionId),
        ),
      )
      .leftJoin(quizStats, eq(quizStats.quizId, quizzes.quizId))
      .where(notDeleted(categories.deletedAt))
      .groupBy(
        categories.categoryId,
        categories.name,
        categories.description,
        categories.slug,
        categories.imageUrl,
        categories.createdAt,
        categories.updatedAt,
      )
      .orderBy(
        desc(sql`COALESCE(SUM(${scoreCol}), 0)`),
        desc(sql`COALESCE(SUM(${quizStats.totalAttempts}), 0)`),
        asc(categories.name),
        asc(categories.categoryId),
      )
      .limit(limit);

    return rows.map((row, index) => ({
      ...row,
      rank: index + 1,
    }));
  }
}
