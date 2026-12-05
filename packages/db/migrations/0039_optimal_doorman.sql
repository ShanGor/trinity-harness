CREATE TABLE "deferred_tool_approvals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"state" text NOT NULL,
	"ticket" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "deferred_tool_session_prompt" ON "deferred_tool_approvals" USING btree ("session_id","prompt_id");--> statement-breakpoint
CREATE INDEX "deferred_tool_state_expiry" ON "deferred_tool_approvals" USING btree ("state","expires_at");