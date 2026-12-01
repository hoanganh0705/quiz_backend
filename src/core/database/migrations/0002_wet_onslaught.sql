ALTER TABLE "social_feed_activities" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "user_follows" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "social_feed_activities" CASCADE;--> statement-breakpoint
DROP TABLE "user_follows" CASCADE;--> statement-breakpoint
ALTER TABLE "quiz_attempts" DROP CONSTRAINT "quiz_attempts_status_check";--> statement-breakpoint
ALTER TABLE "review_reports" DROP CONSTRAINT "review_reports_reason_nonblank";--> statement-breakpoint
DROP INDEX "idx_quiz_attempts_version_status_created";--> statement-breakpoint
CREATE INDEX "idx_quiz_attempts_version_status_created" ON "quiz_attempts" USING btree ("quiz_version_id" uuid_ops,"status" enum_ops,"created_at" timestamptz_ops);--> statement-breakpoint
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_status_check" CHECK (status::text = ANY (ARRAY['started'::text, 'completed'::text, 'abandoned'::text]));--> statement-breakpoint
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_reason_nonblank" CHECK (length(btrim(reason::text)) > 0);--> statement-breakpoint
DROP TYPE "public"."social_feed_activity_type";