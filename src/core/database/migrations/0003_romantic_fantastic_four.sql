CREATE TABLE "conversation_participants" (
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"last_read_at" timestamp with time zone,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_participants_pkey" PRIMARY KEY("conversation_id","user_id"),
	CONSTRAINT "conversation_participants_unread_non_negative" CHECK (unread_count >= 0)
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"conversation_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"participant_a_id" uuid NOT NULL,
	"participant_b_id" uuid NOT NULL,
	"last_message_id" uuid,
	"last_message_preview" text,
	"last_message_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_canonical_pair" CHECK (participant_a_id < participant_b_id)
);
--> statement-breakpoint
CREATE TABLE "direct_messages" (
	"message_id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"client_message_id" uuid,
	"content" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("conversation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_a_id_fkey" FOREIGN KEY ("participant_a_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_participant_b_id_fkey" FOREIGN KEY ("participant_b_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("conversation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_messages" ADD CONSTRAINT "direct_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_conversation_participants_user_unread" ON "conversation_participants" USING btree ("user_id" uuid_ops,"unread_count" int4_ops);--> statement-breakpoint
CREATE INDEX "idx_conversations_participant_a" ON "conversations" USING btree ("participant_a_id" uuid_ops);--> statement-breakpoint
CREATE INDEX "idx_conversations_participant_b" ON "conversations" USING btree ("participant_b_id" uuid_ops);--> statement-breakpoint
CREATE INDEX "idx_conversations_last_message_at" ON "conversations" USING btree ("last_message_at" timestamptz_ops,"conversation_id" uuid_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_conversations_participant_pair" ON "conversations" USING btree ("participant_a_id" uuid_ops,"participant_b_id" uuid_ops);--> statement-breakpoint
CREATE INDEX "idx_direct_messages_conv_created" ON "direct_messages" USING btree ("conversation_id" uuid_ops,"created_at" timestamptz_ops,"message_id" uuid_ops);--> statement-breakpoint
CREATE INDEX "idx_direct_messages_sender" ON "direct_messages" USING btree ("sender_id" uuid_ops);--> statement-breakpoint
CREATE UNIQUE INDEX "uq_direct_messages_client_id" ON "direct_messages" USING btree ("conversation_id" uuid_ops,"sender_id" uuid_ops,"client_message_id" uuid_ops) WHERE client_message_id IS NOT NULL;