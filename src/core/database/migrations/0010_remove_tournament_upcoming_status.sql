ALTER TABLE "tournaments" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
UPDATE "tournaments" SET "status" = 'registration' WHERE "status" = 'upcoming';--> statement-breakpoint
ALTER TABLE "tournaments" ALTER COLUMN "status" SET DEFAULT 'registration'::text;--> statement-breakpoint
DROP TYPE "public"."tournament_status";--> statement-breakpoint
CREATE TYPE "public"."tournament_status" AS ENUM('registration', 'ongoing', 'finished', 'cancelled');--> statement-breakpoint
ALTER TABLE "tournaments" ALTER COLUMN "status" SET DEFAULT 'registration'::"public"."tournament_status";--> statement-breakpoint
ALTER TABLE "tournaments" ALTER COLUMN "status" SET DATA TYPE "public"."tournament_status" USING "status"::"public"."tournament_status";--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "starting_soon_notified_at" timestamp with time zone;
