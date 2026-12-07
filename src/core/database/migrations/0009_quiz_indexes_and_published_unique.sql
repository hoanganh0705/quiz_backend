DROP INDEX IF EXISTS "idx_quiz_stats_avg_rating_desc";
--> statement-breakpoint
CREATE INDEX "idx_quiz_stats_avg_rating_desc"
  ON "quiz_stats" USING btree ("avg_rating" DESC NULLS LAST, "quiz_id" ASC NULLS LAST)
  WHERE ("rating_count" > 0);
--> statement-breakpoint

DROP INDEX IF EXISTS "idx_quiz_stats_avg_score_percent_desc";
--> statement-breakpoint
CREATE INDEX "idx_quiz_stats_avg_score_percent_desc"
  ON "quiz_stats" USING btree ("avg_score_percent" DESC NULLS FIRST, "quiz_id" ASC NULLS LAST);
--> statement-breakpoint

DROP INDEX IF EXISTS "idx_quiz_stats_total_attempts_desc";
--> statement-breakpoint
CREATE INDEX "idx_quiz_stats_total_attempts_desc"
  ON "quiz_stats" USING btree ("total_attempts" DESC NULLS FIRST, "quiz_id" ASC NULLS LAST);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS "uq_quiz_versions_single_published"
  ON "quiz_versions" USING btree ("quiz_id")
  WHERE ("status" = 'published');
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_quizzes_featured_active"
  ON "quizzes" USING btree ("updated_at" DESC, "quiz_id" DESC)
  WHERE ("deleted_at" IS NULL AND "is_hidden" = false AND "is_featured" = true);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_quiz_versions_quiz_created_desc"
  ON "quiz_versions" USING btree ("quiz_id", "created_at" DESC, "quiz_version_id" DESC);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_quiz_attempts_version_started_at"
  ON "quiz_attempts" USING btree ("quiz_version_id", "started_at");
--> statement-breakpoint

DROP INDEX IF EXISTS "idx_quiz_versions_quiz_id";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_quiz_tags_quiz_id";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_bookmarked_quizzes_collection_id";
