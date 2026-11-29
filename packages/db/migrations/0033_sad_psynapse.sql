ALTER TABLE "persona_events" ALTER COLUMN "auto_save_enabled" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "user_personas" ALTER COLUMN "auto_save_enabled" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "tool_preferences" jsonb DEFAULT '{"disabledTools":[]}'::jsonb NOT NULL;