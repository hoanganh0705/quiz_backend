import { BadRequestException, Inject, Injectable } from '@nestjs/common';

import { sql } from 'drizzle-orm';

import { DRIZZLE_READ } from '@/core/database/drizzle.constants';

import { escapeLikePattern } from '@/common/utils/sql.util';

import type { SQL } from 'drizzle-orm';
import type { DrizzleDB } from '@/core/database/database.module';
import type {
  GlobalSearchResult,
  SearchCategoryResult,
  SearchCommentResult,
  SearchQuizResult,
  SearchTagResult,
  SearchUserResult,
} from '../domain';

type TsQueryConfig = 'simple' | 'english';

interface SearchVectorExpression {
  sql: SQL;
}

@Injectable()
export class SearchApplicationService {
  constructor(@Inject(DRIZZLE_READ) private readonly db: DrizzleDB) {}

  private async executeTypedQuery<TResult>(query: SQL): Promise<TResult[]> {
    const result = (await this.db.execute(query)) as { rows: TResult[] };
    return result.rows;
  }

  private sanitizePrefixToken(token: string): string {
    return token.replace(/[^a-z0-9]+/gi, ' ').trim();
  }

  private buildPrefixTsQuery(query: string): string {
    return query
      .split(/\s+/)
      .flatMap((token) => this.sanitizePrefixToken(token).split(/\s+/))
      .filter((token) => token.length > 0)
      .map((token) => token.toLowerCase())
      .map((token) => `${token}:*`)
      .join(' & ');
  }

  private buildSearchCondition(
    vector: SearchVectorExpression,
    config: TsQueryConfig,
    query: string,
  ): SQL {
    const prefixQuery = this.buildPrefixTsQuery(query);

    if (!prefixQuery) {
      return sql`${vector.sql} @@ websearch_to_tsquery(${config}, ${query})`;
    }

    return sql`(
      ${vector.sql} @@ websearch_to_tsquery(${config}, ${query})
      OR ${vector.sql} @@ to_tsquery(${config}, ${prefixQuery})
    )`;
  }

  private buildRankExpression(
    vector: SearchVectorExpression,
    config: TsQueryConfig,
    query: string,
  ): SQL {
    const prefixQuery = this.buildPrefixTsQuery(query);

    if (!prefixQuery) {
      return sql`ts_rank_cd(${vector.sql}, websearch_to_tsquery(${config}, ${query}))`;
    }

    return sql`greatest(
      ts_rank_cd(${vector.sql}, websearch_to_tsquery(${config}, ${query})),
      ts_rank_cd(${vector.sql}, to_tsquery(${config}, ${prefixQuery}))
    )`;
  }

  async search(rawQuery: string, limit: number): Promise<GlobalSearchResult> {
    const query = rawQuery.trim();

    if (!query) {
      throw new BadRequestException('Search query must not be empty');
    }

    const [usersResult, quizzesResult, commentResults, categoriesResult, tagsResult] =
      await Promise.all([
        this.searchUsers(query, limit),
        this.searchQuizzes(query, limit),
        this.searchComments(query, limit),
        this.searchCategories(query, limit),
        this.searchTags(query, limit),
      ]);

    return {
      query,
      limit,
      nextCursor: null,
      hasNextPage: false,
      users: usersResult,
      quizzes: quizzesResult,
      comments: commentResults,
      categories: categoriesResult,
      tags: tagsResult,
    };
  }

  private async searchUsers(query: string, limit: number): Promise<SearchUserResult[]> {
    const usernameVector = sql`coalesce(u.user_search_vector, to_tsvector('simple', coalesce(u.username, '')))`;
    const displayNameVector = sql`to_tsvector('simple', coalesce(up.display_name, ''))`;

    const userSearchCondition = this.buildSearchCondition({ sql: usernameVector }, 'simple', query);
    const displayNameSearchCondition = this.buildSearchCondition(
      { sql: displayNameVector },
      'simple',
      query,
    );
    const userRank = this.buildRankExpression({ sql: usernameVector }, 'simple', query);
    const displayNameRank = this.buildRankExpression({ sql: displayNameVector }, 'simple', query);

    const rows = await this.executeTypedQuery<SearchUserResult & { rank: number }>(sql`
      SELECT
        u.user_id AS "userId",
        u.username AS "username",
        up.display_name AS "displayName",
        greatest(${userRank}, ${displayNameRank}) AS "rank"
      FROM users u
      LEFT JOIN user_profiles up ON up.user_id = u.user_id
      LEFT JOIN user_profile_settings ups ON ups.user_id = u.user_id
      WHERE u.deleted_at IS NULL
        AND coalesce(ups.is_public, true) = true
        AND (${userSearchCondition} OR ${displayNameSearchCondition})
      ORDER BY "rank" DESC, length(u.username) ASC, u.username ASC
      LIMIT ${limit}
    `);

    return rows.map(({ userId, username, displayName }) => ({ userId, username, displayName }));
  }

  private async searchQuizzes(query: string, limit: number): Promise<SearchQuizResult[]> {
    const quizEnglishCondition = this.buildSearchCondition(
      { sql: sql`q.quiz_search_vector` },
      'english',
      query,
    );
    const quizSimpleCondition = this.buildSearchCondition(
      { sql: sql`q.quiz_search_vector` },
      'simple',
      query,
    );
    const quizRank = this.buildRankExpression({ sql: sql`q.quiz_search_vector` }, 'english', query);
    const rows = await this.executeTypedQuery<SearchQuizResult>(sql`
      SELECT
        q.quiz_id AS "quizId",
        q.title AS "title",
        q.slug AS "slug"
      FROM quizzes q
      WHERE q.deleted_at IS NULL
        AND q.is_hidden = false
        AND q.published_version_id IS NOT NULL
        AND (${quizEnglishCondition} OR ${quizSimpleCondition})
      ORDER BY ${quizRank} DESC, q.title ASC
      LIMIT ${limit}
    `);

    return rows.map(({ quizId, title, slug }) => ({ quizId, title, slug }));
  }

  private async searchComments(query: string, limit: number): Promise<SearchCommentResult[]> {
    const escapedPattern = `%${escapeLikePattern(query)}%`;
    const rows = await this.executeTypedQuery<{
      commentId: string;
      quizId: string;
      body: string;
    }>(sql`
      SELECT
        c.comment_id AS "commentId",
        c.quiz_id AS "quizId",
        c.body AS "body"
      FROM comments c
      INNER JOIN quizzes q ON q.quiz_id = c.quiz_id
      WHERE c.deleted_at IS NULL
        AND c.is_hidden = false
        AND q.deleted_at IS NULL
        AND q.is_hidden = false
        AND q.published_version_id IS NOT NULL
        AND c.body ILIKE ${escapedPattern} ESCAPE '\'
      ORDER BY c.created_at DESC
      LIMIT ${limit}
    `);

    return rows.map(({ commentId, quizId, body }) => ({
      commentId,
      quizId,
      excerpt: this.buildExcerpt(body, query),
    }));
  }

  private async searchCategories(query: string, limit: number): Promise<SearchCategoryResult[]> {
    const categoryVector = sql`to_tsvector('simple', coalesce(c.name, '') || ' ' || coalesce(c.slug, '') || ' ' || coalesce(c.description, ''))`;
    const categorySearchCondition = this.buildSearchCondition(
      { sql: categoryVector },
      'simple',
      query,
    );
    const categoryRank = this.buildRankExpression({ sql: categoryVector }, 'simple', query);
    const rows = await this.executeTypedQuery<SearchCategoryResult>(sql`
      SELECT
        c.category_id AS "categoryId",
        c.name AS "name",
        c.slug AS "slug"
      FROM categories c
      WHERE c.deleted_at IS NULL
        AND ${categorySearchCondition}
      ORDER BY ${categoryRank} DESC, c.name ASC
      LIMIT ${limit}
    `);

    return rows.map(({ categoryId, name, slug }) => ({ categoryId, name, slug }));
  }

  private async searchTags(query: string, limit: number): Promise<SearchTagResult[]> {
    const tagVector = sql`to_tsvector('simple', coalesce(t.name, '') || ' ' || coalesce(t.slug, ''))`;
    const tagSearchCondition = this.buildSearchCondition({ sql: tagVector }, 'simple', query);
    const tagRank = this.buildRankExpression({ sql: tagVector }, 'simple', query);
    const rows = await this.executeTypedQuery<SearchTagResult>(sql`
      SELECT
        t.tag_id AS "tagId",
        t.name AS "name"
      FROM tags t
      WHERE t.deleted_at IS NULL
        AND ${tagSearchCondition}
      ORDER BY ${tagRank} DESC, t.name ASC
      LIMIT ${limit}
    `);

    return rows.map(({ tagId, name }) => ({ tagId, name }));
  }

  private buildExcerpt(body: string, query: string, maxLength = 160): string | null {
    if (!body) return null;

    const normalizedQuery = query.trim();
    if (normalizedQuery.length === 0) {
      return body.length > maxLength ? `${body.slice(0, maxLength).trimEnd()}…` : body;
    }

    const lowerBody = body.toLowerCase();
    const lowerQuery = normalizedQuery.toLowerCase();
    const matchIndex = lowerBody.indexOf(lowerQuery);

    if (matchIndex === -1) {
      return body.length > maxLength ? `${body.slice(0, maxLength).trimEnd()}…` : body;
    }

    const halfWindow = Math.floor(maxLength / 2);
    const start = Math.max(0, matchIndex - halfWindow);
    const end = Math.min(body.length, start + maxLength);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < body.length ? '…' : '';

    return `${prefix}${body.slice(start, end).trim()}${suffix}`;
  }
}
