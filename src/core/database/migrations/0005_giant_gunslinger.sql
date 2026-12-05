ALTER TABLE "bookmark_collections" DROP CONSTRAINT "uq_bookmark_collections_user_name";--> statement-breakpoint
ALTER TABLE "quiz_answer_options" DROP CONSTRAINT "uq_quiz_answer_options_question_position";--> statement-breakpoint
ALTER TABLE "quiz_questions" DROP CONSTRAINT "uq_quiz_questions_version_position";--> statement-breakpoint
ALTER TABLE "quiz_reviews" DROP CONSTRAINT "uq_quiz_reviews_quiz_user";--> statement-breakpoint
ALTER TABLE "tournament_rounds" DROP CONSTRAINT "uq_tournament_rounds_tournament_round_number";--> statement-breakpoint
ALTER TABLE "password_history" DROP CONSTRAINT "password_history_user_id_users_user_id_fk";
--> statement-breakpoint
DROP INDEX "idx_user_profile_settings_user_id";--> statement-breakpoint
DROP INDEX "idx_user_profiles_user_id";--> statement-breakpoint
DROP INDEX "idx_notification_preferences_user_id";--> statement-breakpoint
ALTER TABLE "user_activity_events" ALTER COLUMN "metadata" DROP DEFAULT;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_quiz_reviews_quiz_user" ON "quiz_reviews" USING btree ("quiz_id","user_id") WHERE "quiz_reviews"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE "bookmark_collections" ADD CONSTRAINT "uq_bookmark_collections_user_name" UNIQUE("user_id","name");--> statement-breakpoint
ALTER TABLE "quiz_answer_options" ADD CONSTRAINT "uq_quiz_answer_options_question_position" UNIQUE("question_id","position");--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "uq_quiz_questions_version_position" UNIQUE("quiz_version_id","position");--> statement-breakpoint
ALTER TABLE "tournament_rounds" ADD CONSTRAINT "uq_tournament_rounds_tournament_round_number" UNIQUE("tournament_id","round_number");