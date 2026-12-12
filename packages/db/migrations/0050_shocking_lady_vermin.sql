ALTER TABLE "workspace_catalog" ADD COLUMN "active_attempt_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_catalog" ADD COLUMN "active_session_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_catalog" ADD COLUMN "active_prompt_id" uuid;--> statement-breakpoint
ALTER TABLE "workspace_catalog" ADD COLUMN "execution_fence" bigint DEFAULT 0 NOT NULL;