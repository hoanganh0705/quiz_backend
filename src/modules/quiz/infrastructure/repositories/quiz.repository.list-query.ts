import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { quizStats, quizTags, quizVersions } from '@/core/database/schema';

import { QUIZ_COLUMNS } from './quiz.repository.columns';

import type { SQL } from 'drizzle-orm';
import type { QuizListFilters } from '@/modules/quiz/domain/ports';
import type { QuizCursor } from '@/modules/quiz/domain/ports/quiz-repository.port';

export type ListQuerySortKey = 'newest' | 'popular' | 'top_rated' | 'trending';

export type ListQueryPlan = {
  filters: SQL[];
  orderBy: SQL[];
  sortKey: ListQuerySortKey;
  sortMetricExpr?: SQL<number>;
};

function getSortMetricExpr(sortKey: ListQuerySortKey): SQL<number> | undefined {
  if (sortKey === 'popular') {
    return sql<number>`coalesce(${quizStats.popularityScore}::numeric, 0)::float8`;
  }
  if (sortKey === 'top_rated') {
    return sql<number>`coalesce(${quizStats.avgRating}::numeric, 0)::float8`;
  }
  if (sortKey === 'trending') {
    return sql<number>`coalesce(${quizStats.trendingScore}::numeric, 0)::float8`;
  }
  return undefined;
}

/**
 * Builds the (filter, orderBy, sortKey) tuple shared by every list
 * endpoint (public, by-creator, drafts-by-creator,
 * published-by-creator).
 */
export function buildQuizListQuery(
  filtersIn: QuizListFilters | undefined,
  cursor: QuizCursor | null | undefined,
): ListQueryPlan {
  const filters: SQL[] = [sql`${QUIZ_COLUMNS.deletedAt} IS NULL`];

  if (filtersIn?.isHidden !== undefined) {
    filters.push(eq(QUIZ_COLUMNS.isHidden, filtersIn.isHidden));
  } else {
    filters.push(eq(QUIZ_COLUMNS.isHidden, false));
  }

  if (filtersIn?.featured !== undefined) {
    filters.push(eq(QUIZ_COLUMNS.isFeatured, filtersIn.featured));
  }

  if (filtersIn?.difficulty) {
    filters.push(
      sql`exists (
        select 1
        from ${quizVersions} qv_filter
        where qv_filter.quiz_id = ${QUIZ_COLUMNS.quizId}
          and qv_filter.quiz_version_id = ${QUIZ_COLUMNS.publishedVersionId}
          and qv_filter.difficulty = ${filtersIn.difficulty}
      )`,
    );
  }

  if (filtersIn?.categoryId) {
    filters.push(eq(QUIZ_COLUMNS.categoryId, filtersIn.categoryId));
  }

  if (filtersIn?.tagIds && filtersIn.tagIds.length > 0) {
    filters.push(
      sql`exists (
        select 1
        from ${quizTags}
        where ${quizTags.quizId} = ${QUIZ_COLUMNS.quizId}
          and ${inArray(quizTags.tagId, filtersIn.tagIds)}
      )`,
    );
  }

  if (filtersIn?.creatorId) {
    filters.push(eq(QUIZ_COLUMNS.creatorId, filtersIn.creatorId));
  }

  if (filtersIn?.q) {
    const tsquery = sql<string>`websearch_to_tsquery('simple', ${filtersIn.q})`;
    filters.push(sql`${QUIZ_COLUMNS.quizSearchVector} @@ ${tsquery}`);
  }

  if (filtersIn?.minRating !== undefined) {
    filters.push(
      sql`exists (
        select 1
        from ${quizStats}
        where ${quizStats.quizId} = ${QUIZ_COLUMNS.quizId}
          and ${quizStats.avgRating} >= ${filtersIn.minRating}
      )`,
    );
  }

  const sortKey = filtersIn?.sort ?? 'newest';
  const sortMetricExpr = getSortMetricExpr(sortKey);

  if (cursor) {
    if (sortMetricExpr && cursor.sortValue !== undefined) {
      filters.push(
        or(
          sql`${sortMetricExpr} < ${cursor.sortValue}`,
          and(
            sql`${sortMetricExpr} = ${cursor.sortValue}`,
            sql`${QUIZ_COLUMNS.createdAt} < ${cursor.createdAt}`,
          ),
          and(
            sql`${sortMetricExpr} = ${cursor.sortValue}`,
            eq(QUIZ_COLUMNS.createdAt, cursor.createdAt),
            sql`${QUIZ_COLUMNS.quizId} < ${cursor.quizId}`,
          ),
        ) as SQL,
      );
    } else {
      filters.push(
        or(
          sql`${QUIZ_COLUMNS.createdAt} < ${cursor.createdAt}`,
          and(
            eq(QUIZ_COLUMNS.createdAt, cursor.createdAt),
            sql`${QUIZ_COLUMNS.quizId} < ${cursor.quizId}`,
          ),
        ) as SQL,
      );
    }
  }

  const orderBy: SQL[] = sortMetricExpr
    ? [sql`${sortMetricExpr} desc`, desc(QUIZ_COLUMNS.createdAt), desc(QUIZ_COLUMNS.quizId)]
    : [desc(QUIZ_COLUMNS.createdAt), desc(QUIZ_COLUMNS.quizId)];

  return { filters, orderBy, sortKey, sortMetricExpr };
}
