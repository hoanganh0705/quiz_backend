import { Inject, Injectable } from '@nestjs/common';

import { and, asc, desc, eq, gt, lt, or, sql, type SQL } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';
import { categories } from '@/core/database/schema';

import { notDeleted } from '@/common/database/soft-delete.helper';
import { resolvePgError } from '@/common/utils/db-error.util';

import { CategoryNameConflictError, CategorySlugConflictError } from '../../domain/errors';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  CategoryRepositoryPort,
  CategorySortField,
  SortDirection,
} from '../../domain/ports/category-repository.port';
import type {
  CategoryRow,
  CategoryRowWithDeleted,
} from '../../domain/ports/category-repository.types';
import type { CategoryCursorPayload } from '../../types/category.types';

const CATEGORY_COLUMNS = {
  categoryId: categories.categoryId,
  name: categories.name,
  description: categories.description,
  slug: categories.slug,
  imageUrl: categories.imageUrl,
  createdAt: categories.createdAt,
  updatedAt: categories.updatedAt,
};

const CATEGORY_READ_COLUMNS = {
  ...CATEGORY_COLUMNS,
  followerCount: sql<number>`(SELECT COUNT(*)::int FROM category_follows cf WHERE cf.category_id = ${categories.categoryId} AND cf.deleted_at IS NULL)`,
  quizCount: sql<number>`(SELECT COUNT(*)::int FROM quizzes q WHERE q.category_id = ${categories.categoryId} AND q.deleted_at IS NULL AND q.is_hidden = false AND q.published_version_id IS NOT NULL)`,
};

const CATEGORY_COLUMNS_WITH_DELETED = {
  ...CATEGORY_COLUMNS,
  deletedAt: categories.deletedAt,
};

const rethrowCategoryConstraintError = (error: unknown): never => {
  const { code, constraint } = resolvePgError(error);
  if (code === '23505') {
    if (constraint === 'uq_categories_name_active') {
      throw new CategoryNameConflictError();
    }
    throw new CategorySlugConflictError();
  }
  throw error;
};

@Injectable()
export class CategoryRepository implements CategoryRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findById(categoryId: string): Promise<CategoryRow | null> {
    const [row] = await this.db
      .select(CATEGORY_READ_COLUMNS)
      .from(categories)
      .where(and(eq(categories.categoryId, categoryId), notDeleted(categories.deletedAt)))
      .limit(1);

    return row ?? null;
  }

  async findByIdIncludingDeleted(categoryId: string): Promise<CategoryRowWithDeleted | null> {
    const [row] = await this.db
      .select(CATEGORY_COLUMNS_WITH_DELETED)
      .from(categories)
      .where(eq(categories.categoryId, categoryId))
      .limit(1);

    return row ?? null;
  }

  async findBySlug(slug: string): Promise<CategoryRow | null> {
    const [row] = await this.db
      .select(CATEGORY_READ_COLUMNS)
      .from(categories)
      .where(and(eq(categories.slug, slug), notDeleted(categories.deletedAt)))
      .limit(1);

    return row ?? null;
  }

  async findMany(params: {
    limit: number;
    cursor?: CategoryCursorPayload | null;
    sort?: { field: CategorySortField; direction: SortDirection };
  }): Promise<CategoryRow[]> {
    const { limit, cursor } = params;
    const sortSpec = params.sort ?? { field: 'createdAt', direction: 'desc' };
    const isAsc = sortSpec.direction === 'asc';
    const compare = isAsc ? gt : lt;

    const primaryColumn = sortSpec.field === 'name' ? categories.name : categories.createdAt;
    const primaryOrder = isAsc ? asc(primaryColumn) : desc(primaryColumn);
    const tieBreakerOrder = isAsc ? asc(categories.categoryId) : desc(categories.categoryId);

    let cursorCondition: SQL | undefined;
    if (cursor) {
      if (sortSpec.field === 'name' && cursor.name !== undefined) {
        cursorCondition = or(
          compare(categories.name, cursor.name),
          and(eq(categories.name, cursor.name), compare(categories.categoryId, cursor.categoryId)),
        );
      } else {
        cursorCondition = or(
          compare(categories.createdAt, cursor.createdAt),
          and(
            eq(categories.createdAt, cursor.createdAt),
            compare(categories.categoryId, cursor.categoryId),
          ),
        );
      }
    }

    const rows = await this.db
      .select(CATEGORY_READ_COLUMNS)
      .from(categories)
      .where(
        cursorCondition
          ? and(notDeleted(categories.deletedAt), cursorCondition)
          : notDeleted(categories.deletedAt),
      )
      .orderBy(primaryOrder, tieBreakerOrder)
      .limit(limit + 1);

    return rows;
  }

  async create(params: {
    name: string;
    slug: string;
    description: string | null;
    imageUrl: string | null;
    nowIso: string;
  }): Promise<CategoryRow> {
    try {
      const [row] = await this.db
        .insert(categories)
        .values({
          name: params.name,
          slug: params.slug,
          description: params.description,
          imageUrl: params.imageUrl,
          createdAt: params.nowIso,
          updatedAt: params.nowIso,
        })
        .returning(CATEGORY_COLUMNS);

      return row;
    } catch (error: unknown) {
      return rethrowCategoryConstraintError(error);
    }
  }

  async update(params: {
    categoryId: string;
    patch: {
      name?: string;
      description?: string | null;
      slug?: string;
      imageUrl?: string | null;
    };
    nowIso: string;
  }): Promise<CategoryRow | null> {
    try {
      const [row] = await this.db
        .update(categories)
        .set({ ...params.patch, updatedAt: params.nowIso })
        .where(and(eq(categories.categoryId, params.categoryId), notDeleted(categories.deletedAt)))
        .returning(CATEGORY_COLUMNS);

      return row ?? null;
    } catch (error: unknown) {
      return rethrowCategoryConstraintError(error);
    }
  }

  async softDelete(categoryId: string, nowIso: string): Promise<boolean> {
    const [row] = await this.db
      .update(categories)
      .set({ deletedAt: nowIso, updatedAt: nowIso })
      .where(and(eq(categories.categoryId, categoryId), notDeleted(categories.deletedAt)))
      .returning({ categoryId: categories.categoryId });

    return Boolean(row);
  }

  async restore(categoryId: string, nowIso: string): Promise<CategoryRow | null> {
    try {
      const [row] = await this.db
        .update(categories)
        .set({ deletedAt: null, updatedAt: nowIso })
        .where(and(eq(categories.categoryId, categoryId), sql`${categories.deletedAt} IS NOT NULL`))
        .returning(CATEGORY_COLUMNS);

      return row ?? null;
    } catch (error: unknown) {
      return rethrowCategoryConstraintError(error);
    }
  }
}
