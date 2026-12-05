CREATE TABLE "private_message_bindings" (
	"destination" text PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "private_message_outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"destination" text NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"call_id" text NOT NULL,
	"policy" text NOT NULL,
	"text" text,
	"state" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"next_at" timestamp with time zone NOT NULL,
	"receipt" text,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "private_message_binding_owner" ON "private_message_bindings" USING btree ("tenant_id","user_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "private_message_source" ON "private_message_outbox" USING btree ("session_id","prompt_id","call_id");--> statement-breakpoint
CREATE INDEX "private_message_due" ON "private_message_outbox" USING btree ("destination","state","next_at");