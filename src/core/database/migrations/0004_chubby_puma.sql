CREATE TYPE "public"."payment_attempt_status" AS ENUM('initiated', 'pending', 'succeeded', 'late_succeeded', 'failed', 'cancelled', 'expired', 'amount_mismatch');--> statement-breakpoint
CREATE TYPE "public"."payment_checkout_mode" AS ENUM('qr_inline', 'redirect');--> statement-breakpoint
CREATE TYPE "public"."payment_order_status" AS ENUM('pending', 'paid', 'fulfilled', 'fulfillment_failed', 'partially_refunded', 'refunded', 'cancelled', 'expired', 'failed', 'requires_review');--> statement-breakpoint
CREATE TYPE "public"."payment_product_type" AS ENUM('coin_pack', 'subscription_pass');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('payos', 'stripe', 'paddle', 'fake');--> statement-breakpoint
CREATE TYPE "public"."payment_refund_method" AS ENUM('manual_bank_transfer', 'provider_api', 'coin_credit');--> statement-breakpoint
CREATE TYPE "public"."payment_refund_status" AS ENUM('requested', 'processing', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."payment_webhook_status" AS ENUM('received', 'processed', 'ignored', 'failed');--> statement-breakpoint
ALTER TYPE "public"."coin_reason" ADD VALUE 'COIN_PACK_PURCHASE';--> statement-breakpoint
ALTER TYPE "public"."coin_reason" ADD VALUE 'COIN_PACK_REFUND';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'payment_succeeded';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'payment_refunded';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'payment_action_required';--> statement-breakpoint
CREATE SEQUENCE "public"."payment_provider_order_code_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 100001 CACHE 1;--> statement-breakpoint
CREATE TABLE "payment_attempts" (
	"attempt_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"order_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_order_code" bigint,
	"provider_payment_id" text,
	"checkout_mode" "payment_checkout_mode" NOT NULL,
	"checkout_url" text,
	"qr_payload" jsonb,
	"status" "payment_attempt_status" DEFAULT 'initiated' NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"paid_amount_minor" bigint,
	"expires_at" timestamp with time zone NOT NULL,
	"provider_raw_response" jsonb,
	"version" integer DEFAULT 1 NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_attempts_amount_minor_positive" CHECK ("payment_attempts"."amount_minor" > 0),
	CONSTRAINT "payment_attempts_paid_amount_nonneg" CHECK ("payment_attempts"."paid_amount_minor" IS NULL OR "payment_attempts"."paid_amount_minor" >= 0),
	CONSTRAINT "payment_attempts_version_positive" CHECK ("payment_attempts"."version" > 0),
	CONSTRAINT "payment_attempts_currency_upper" CHECK ("payment_attempts"."currency" = upper("payment_attempts"."currency")),
	CONSTRAINT "payment_attempts_qr_payload_object" CHECK ("payment_attempts"."qr_payload" IS NULL OR jsonb_typeof("payment_attempts"."qr_payload") = 'object'::text)
);
--> statement-breakpoint
CREATE TABLE "payment_orders" (
	"order_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"order_type" "payment_product_type" NOT NULL,
	"status" "payment_order_status" DEFAULT 'pending' NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"refunded_amount_minor" bigint DEFAULT 0 NOT NULL,
	"product_snapshot" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"fulfillment_ref" text,
	"failure_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"paid_at" timestamp with time zone,
	"fulfilled_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_orders_amount_minor_positive" CHECK ("payment_orders"."amount_minor" > 0),
	CONSTRAINT "payment_orders_refunded_amount_bounds" CHECK ("payment_orders"."refunded_amount_minor" >= 0 AND "payment_orders"."refunded_amount_minor" <= "payment_orders"."amount_minor"),
	CONSTRAINT "payment_orders_version_positive" CHECK ("payment_orders"."version" > 0),
	CONSTRAINT "payment_orders_currency_upper" CHECK ("payment_orders"."currency" = upper("payment_orders"."currency")),
	CONSTRAINT "payment_orders_product_snapshot_object" CHECK (jsonb_typeof("payment_orders"."product_snapshot") = 'object'::text)
);
--> statement-breakpoint
CREATE TABLE "payment_products" (
	"product_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"sku" text NOT NULL,
	"product_type" "payment_product_type" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"grant_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_products_sku_nonblank" CHECK (length(btrim("payment_products"."sku")) > 0),
	CONSTRAINT "payment_products_name_nonblank" CHECK (length(btrim("payment_products"."name")) > 0),
	CONSTRAINT "payment_products_amount_minor_positive" CHECK ("payment_products"."amount_minor" > 0),
	CONSTRAINT "payment_products_currency_upper" CHECK ("payment_products"."currency" = upper("payment_products"."currency")),
	CONSTRAINT "payment_products_grant_config_object" CHECK (jsonb_typeof("payment_products"."grant_config") = 'object'::text)
);
--> statement-breakpoint
CREATE TABLE "payment_refunds" (
	"refund_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"order_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"refund_method" "payment_refund_method" NOT NULL,
	"status" "payment_refund_status" DEFAULT 'requested' NOT NULL,
	"reason" text NOT NULL,
	"external_reference" text,
	"coin_clawback_tx_id" uuid,
	"clawback_coins" integer DEFAULT 0 NOT NULL,
	"unrecovered_coins" integer DEFAULT 0 NOT NULL,
	"initiated_by_user_id" uuid NOT NULL,
	"completed_by_user_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "payment_refunds_amount_minor_positive" CHECK ("payment_refunds"."amount_minor" > 0),
	CONSTRAINT "payment_refunds_clawback_coins_nonneg" CHECK ("payment_refunds"."clawback_coins" >= 0),
	CONSTRAINT "payment_refunds_unrecovered_coins_nonneg" CHECK ("payment_refunds"."unrecovered_coins" >= 0),
	CONSTRAINT "payment_refunds_reason_nonblank" CHECK (length(btrim("payment_refunds"."reason")) > 0),
	CONSTRAINT "payment_refunds_currency_upper" CHECK ("payment_refunds"."currency" = upper("payment_refunds"."currency")),
	CONSTRAINT "payment_refunds_metadata_object" CHECK (jsonb_typeof("payment_refunds"."metadata") = 'object'::text)
);
--> statement-breakpoint
CREATE TABLE "payment_webhook_events" (
	"webhook_event_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"attempt_id" uuid,
	"signature_valid" boolean NOT NULL,
	"processing_status" "payment_webhook_status" DEFAULT 'received' NOT NULL,
	"payload" jsonb NOT NULL,
	"error_message" text,
	"correlation_id" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "payment_webhook_events_payload_object" CHECK (jsonb_typeof("payment_webhook_events"."payload") = 'object'::text)
);
--> statement-breakpoint
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."payment_orders"("order_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "public"."payment_products"("product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."payment_orders"("order_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempts"("attempt_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_coin_clawback_tx_id_fkey" FOREIGN KEY ("coin_clawback_tx_id") REFERENCES "public"."coin_transactions"("transaction_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_initiated_by_user_id_fkey" FOREIGN KEY ("initiated_by_user_id") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_refunds" ADD CONSTRAINT "payment_refunds_completed_by_user_id_fkey" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."users"("user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "public"."payment_attempts"("attempt_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_payment_attempts_order_created" ON "payment_attempts" USING btree ("order_id" uuid_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_attempts_provider_order_code" ON "payment_attempts" USING btree ("provider" enum_ops,"provider_order_code" int8_ops) WHERE provider_order_code IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_attempts_provider_payment_id" ON "payment_attempts" USING btree ("provider" enum_ops,"provider_payment_id" text_ops) WHERE provider_payment_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_attempts_one_active_per_order" ON "payment_attempts" USING btree ("order_id" uuid_ops) WHERE status IN ('initiated', 'pending');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_attempts_one_succeeded_per_order" ON "payment_attempts" USING btree ("order_id" uuid_ops) WHERE status IN ('succeeded', 'late_succeeded');--> statement-breakpoint
CREATE INDEX "idx_payment_attempts_active_expires" ON "payment_attempts" USING btree ("status" enum_ops,"expires_at" timestamptz_ops) WHERE status IN ('initiated', 'pending');--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_orders_user_idempotency" ON "payment_orders" USING btree ("user_id" uuid_ops,"idempotency_key" text_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_orders_user_cursor" ON "payment_orders" USING btree ("user_id" uuid_ops,"created_at" timestamptz_ops,"order_id" uuid_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_orders_status_created" ON "payment_orders" USING btree ("status" enum_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_products_sku" ON "payment_products" USING btree ("sku" text_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_products_active_sort" ON "payment_products" USING btree ("is_active" bool_ops,"currency" bpchar_ops,"sort_order" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_refunds_order_created" ON "payment_refunds" USING btree ("order_id" uuid_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_refunds_status_created" ON "payment_refunds" USING btree ("status" enum_ops,"created_at" timestamptz_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_refunds_coin_clawback_tx" ON "payment_refunds" USING btree ("coin_clawback_tx_id" uuid_ops) WHERE coin_clawback_tx_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payment_webhook_events_provider_event_id" ON "payment_webhook_events" USING btree ("provider" enum_ops,"provider_event_id" text_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_webhook_events_status_received" ON "payment_webhook_events" USING btree ("processing_status" enum_ops,"received_at" timestamptz_ops);--> statement-breakpoint
CREATE INDEX "idx_payment_webhook_events_attempt_id" ON "payment_webhook_events" USING btree ("attempt_id" uuid_ops) WHERE attempt_id IS NOT NULL;