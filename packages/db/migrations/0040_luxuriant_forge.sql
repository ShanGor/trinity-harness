CREATE TABLE "telegram_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"bot_id" text NOT NULL,
	"bot_name" text NOT NULL,
	"sealed_token" text NOT NULL,
	"pairing_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"chat_id" text,
	"enrolled_at" timestamp with time zone,
	"notifications" boolean DEFAULT false NOT NULL,
	"receive_replies" boolean DEFAULT false NOT NULL,
	"allow_agent_messages" boolean DEFAULT false NOT NULL,
	"agent_message_id" uuid,
	CONSTRAINT "telegram_connections_bot_id_unique" UNIQUE("bot_id")
);
--> statement-breakpoint
ALTER TABLE "telegram_connections" ADD CONSTRAINT "telegram_connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "telegram_connections_owner" ON "telegram_connections" USING btree ("tenant_id","user_id");