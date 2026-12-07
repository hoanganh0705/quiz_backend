DROP INDEX "idx_rank_history_user_id";--> statement-breakpoint
DROP INDEX "idx_rank_history_user_period";--> statement-breakpoint
DROP INDEX "idx_user_ranking_user_dirty_updated";--> statement-breakpoint
DROP INDEX "idx_tournament_participants_tournament_id";--> statement-breakpoint
DROP INDEX "idx_tournament_participants_user_id";--> statement-breakpoint
DROP INDEX "idx_tournament_round_participants_participant_id";--> statement-breakpoint
DROP INDEX "idx_tournament_round_participants_round_id";--> statement-breakpoint
DROP INDEX "idx_user_ranking_dirty";--> statement-breakpoint
DROP INDEX "idx_tournament_participants_user_rank_final";--> statement-breakpoint
ALTER TABLE "tournament_participants" ALTER COLUMN "rank_final" SET DATA TYPE integer;--> statement-breakpoint
ALTER TABLE "tournament_round_participants" ALTER COLUMN "rank_in_round" SET DATA TYPE integer;--> statement-breakpoint
CREATE INDEX "idx_user_ranking_all_time_xp_pos" ON "user_ranking" USING btree ("all_time_xp" int4_ops) WHERE all_time_xp > 0;--> statement-breakpoint
CREATE INDEX "idx_user_ranking_weekly_xp_pos" ON "user_ranking" USING btree ("weekly_xp" int4_ops) WHERE weekly_xp > 0;--> statement-breakpoint
CREATE INDEX "idx_user_ranking_monthly_xp_pos" ON "user_ranking" USING btree ("monthly_xp" int4_ops) WHERE monthly_xp > 0;--> statement-breakpoint
CREATE INDEX "idx_user_ranking_daily_xp_pos" ON "user_ranking" USING btree ("daily_xp" int4_ops) WHERE daily_xp > 0;--> statement-breakpoint
CREATE INDEX "idx_user_ranking_dirty" ON "user_ranking" USING btree ("is_dirty" bool_ops) WHERE is_dirty = true;--> statement-breakpoint
CREATE INDEX "idx_tournament_participants_user_rank_final" ON "tournament_participants" USING btree ("user_id" uuid_ops,"rank_final" int4_ops) WHERE rank_final IS NOT NULL;