-- Clean any pre-existing orphan rows before adding ON DELETE CASCADE FKs
DELETE FROM "comment_votes" cv
WHERE NOT EXISTS (SELECT 1 FROM "comments" c WHERE c."comment_id" = cv."comment_id");--> statement-breakpoint
DELETE FROM "comment_reports" cr
WHERE NOT EXISTS (SELECT 1 FROM "comments" c WHERE c."comment_id" = cr."comment_id");--> statement-breakpoint
ALTER TABLE "comment_votes" ADD CONSTRAINT "comment_votes_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("comment_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_reports" ADD CONSTRAINT "comment_reports_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("comment_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_reviews" ALTER COLUMN "helpful_count" SET DATA TYPE integer;--> statement-breakpoint
-- Drop redundant prefix indexes
DROP INDEX IF EXISTS "idx_quiz_reviews_quiz_created_at_desc";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_review_helpful_votes_review_id";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_review_reports_review_id";--> statement-breakpoint
DROP INDEX IF EXISTS "idx_review_reports_status_created";--> statement-breakpoint
-- Recreate drifted DESC indexes with proper sort order and keyset columns
DROP INDEX IF EXISTS "idx_bookmarked_quizzes_collection_bookmarked_at_desc";--> statement-breakpoint
CREATE INDEX "idx_bookmarked_quizzes_collection_bookmarked_at_desc" ON "bookmarked_quizzes" USING btree ("collection_id" uuid_ops,"bookmarked_at" DESC NULLS LAST,"bookmark_id" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_quiz_reviews_quiz_rating";--> statement-breakpoint
CREATE INDEX "idx_quiz_reviews_quiz_rating" ON "quiz_reviews" USING btree ("quiz_id" uuid_ops,"rating" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_quiz_reviews_user_created_at_desc";--> statement-breakpoint
CREATE INDEX "idx_quiz_reviews_user_created_at_desc" ON "quiz_reviews" USING btree ("user_id" uuid_ops,"created_at" DESC NULLS FIRST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_quiz_reviews_active_helpful_count_desc";--> statement-breakpoint
CREATE INDEX "idx_quiz_reviews_active_helpful_count_desc" ON "quiz_reviews" USING btree ("quiz_id","helpful_count" DESC NULLS LAST,"review_id" DESC NULLS LAST) WHERE "quiz_reviews"."deleted_at" IS NULL;--> statement-breakpoint
DROP INDEX IF EXISTS "idx_review_reports_status_created_report_id";--> statement-breakpoint
CREATE INDEX "idx_review_reports_status_created_report_id" ON "review_reports" USING btree ("status" enum_ops,"created_at" DESC NULLS LAST,"report_id" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_review_reports_open_queue";--> statement-breakpoint
CREATE INDEX "idx_review_reports_open_queue" ON "review_reports" USING btree ("created_at" DESC NULLS LAST,"report_id" DESC NULLS LAST) WHERE "review_reports"."status" = 'open';--> statement-breakpoint
DROP INDEX IF EXISTS "idx_comment_reports_status_created";--> statement-breakpoint
CREATE INDEX "idx_comment_reports_status_created" ON "comment_reports" USING btree ("status" enum_ops,"created_at" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_comments_quiz_created";--> statement-breakpoint
CREATE INDEX "idx_comments_quiz_created" ON "comments" USING btree ("quiz_id" uuid_ops,"created_at" DESC NULLS LAST);--> statement-breakpoint
DROP INDEX IF EXISTS "idx_comments_author_created";--> statement-breakpoint
CREATE INDEX "idx_comments_author_created" ON "comments" USING btree ("author_id" uuid_ops,"created_at" DESC NULLS LAST);
