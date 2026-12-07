DROP INDEX "idx_oauth_accounts_user_id";--> statement-breakpoint
DROP INDEX "idx_user_sessions_user_id";--> statement-breakpoint
DROP INDEX "idx_user_sessions_jti_user";--> statement-breakpoint
CREATE INDEX "idx_user_sessions_refresh_token_hash_active" ON "user_sessions" USING btree ("refresh_token_hash" text_ops) WHERE revoked_at IS NULL;