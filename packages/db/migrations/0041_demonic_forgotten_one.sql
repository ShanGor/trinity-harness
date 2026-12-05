CREATE TABLE "telegram_chat_turns" (
	"connection_id" uuid NOT NULL,
	"update_id" bigint NOT NULL,
	"message_id" bigint NOT NULL,
	"session_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"admitted_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	CONSTRAINT "telegram_chat_turns_connection_id_update_id_pk" PRIMARY KEY("connection_id","update_id"),
	CONSTRAINT "telegram_chat_turns_prompt_id_unique" UNIQUE("prompt_id")
);
--> statement-breakpoint
CREATE INDEX "telegram_chat_turns_delivery" ON "telegram_chat_turns" USING btree ("connection_id","state","next_at");