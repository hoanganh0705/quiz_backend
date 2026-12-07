import { Inject, Injectable } from '@nestjs/common';

import { sql } from 'drizzle-orm';

import { DRIZZLE } from '@/core/database/drizzle.constants';

import type { DrizzleDB } from '@/core/database/database.module';
import type {
  QuizRecommendationRepositoryPort,
  ScoredQuizRow,
} from '../../domain/analytics/ports/quiz-recommendation.repository-port';

@Injectable()
export class QuizRecommendationRepository implements QuizRecommendationRepositoryPort {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  async findRecommendedQuizzes(params: {
    userId: string;
    limit: number;
  }): Promise<ScoredQuizRow[]> {
    const WEIGHT_CATEGORY = 50;
    const WEIGHT_TAG = 30;
    const WEIGHT_POPULARITY = 10;
    const WEIGHT_TRENDING = 10;

    const result = await this.db.execute(sql`
      WITH user_attempted_quizzes AS (
        SELECT DISTINCT qv.quiz_id
        FROM quiz_attempts qa
        INNER JOIN quiz_versions qv ON qv.quiz_version_id = qa.quiz_version_id
        WHERE qa.user_id = ${params.userId}
      ),
      user_completed_quizzes AS (
        SELECT DISTINCT qv.quiz_id
        FROM quiz_attempts qa
        INNER JOIN quiz_versions qv ON qv.quiz_version_id = qa.quiz_version_id
        WHERE qa.user_id = ${params.userId}
          AND qa.status = 'completed'
      ),
      user_categories AS (
        SELECT DISTINCT q.category_id
        FROM user_attempted_quizzes uaq
        INNER JOIN quizzes q ON q.quiz_id = uaq.quiz_id
        WHERE q.category_id IS NOT NULL
      ),
      user_tags AS (
        SELECT DISTINCT qt.tag_id
        FROM user_attempted_quizzes uaq
        INNER JOIN quiz_tags qt ON qt.quiz_id = uaq.quiz_id
      ),
      candidate_tag_matches AS (
        SELECT qt.quiz_id, COUNT(DISTINCT qt.tag_id)::int AS tag_match_count
        FROM quiz_tags qt
        INNER JOIN user_tags ut ON ut.tag_id = qt.tag_id
        GROUP BY qt.quiz_id
      ),
      scored AS (
        SELECT
          q.quiz_id AS "quizId",
          q.creator_id AS "creatorId",
          q.title,
          q.description,
          q.slug,
          q.requirements,
          q.image_url AS "imageUrl",
          q.category_id AS "categoryId",
          q.is_featured AS "isFeatured",
          q.is_hidden AS "isHidden",
          q.is_verified AS "isVerified",
          q.published_version_id AS "publishedVersionId",
          q.created_at AS "createdAt",
          q.updated_at AS "updatedAt",
          qv.quiz_version_id AS "publishedVersionQuizVersionId",
          qv.version_number AS "publishedVersionVersionNumber",
          qv.status AS "publishedVersionStatus",
          qv.difficulty AS "publishedVersionDifficulty",
          qv.duration_ms AS "publishedVersionDurationMs",
          qv.passing_score_percent AS "publishedVersionPassingScorePercent",
          qv.reward_xp AS "publishedVersionRewardXp",
          qv.created_by_user_id AS "publishedVersionCreatedByUserId",
          qv.created_at AS "publishedVersionCreatedAt",
          qv.published_at AS "publishedVersionPublishedAt",
          qv.archived_at AS "publishedVersionArchivedAt",
          qv.updated_at AS "publishedVersionUpdatedAt",
          CASE WHEN uc.category_id IS NOT NULL THEN 1 ELSE 0 END AS "categoryMatchCount",
          COALESCE(ctm.tag_match_count, 0) AS "tagMatchCount",
          COALESCE(qs.popularity_score::numeric, 0)::float8 AS "popularityScore",
          COALESCE(qs.trending_score::numeric, 0)::float8 AS "trendingScore",
          (
            ${WEIGHT_CATEGORY} * (CASE WHEN uc.category_id IS NOT NULL THEN 1 ELSE 0 END)
            + ${WEIGHT_TAG} * COALESCE(ctm.tag_match_count, 0)
            + ${WEIGHT_POPULARITY} * COALESCE(qs.popularity_score::numeric, 0)
            + ${WEIGHT_TRENDING} * COALESCE(qs.trending_score::numeric, 0)
          )::float8 AS "recommendationScore"
        FROM quizzes q
        INNER JOIN quiz_versions qv ON q.published_version_id = qv.quiz_version_id
        LEFT JOIN quiz_stats qs ON q.quiz_id = qs.quiz_id
        LEFT JOIN user_categories uc ON q.category_id = uc.category_id
        LEFT JOIN candidate_tag_matches ctm ON q.quiz_id = ctm.quiz_id
        WHERE q.deleted_at IS NULL
          AND q.is_hidden = false
          AND NOT EXISTS (
            SELECT 1 FROM user_completed_quizzes ucq WHERE ucq.quiz_id = q.quiz_id
          )
      )
      SELECT *
      FROM scored
      ORDER BY "recommendationScore" DESC, "createdAt" DESC, "quizId" DESC
      LIMIT ${params.limit}
    `);

    return result.rows;
  }
}
