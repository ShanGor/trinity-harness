CREATE TABLE "companion_episodes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "companion_episodes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"session_id" uuid NOT NULL,
	"prompt_id" uuid NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_memories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_memory_events" (
	"operation_id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_memory_owners" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"suppression_revision" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "companion_memory_owners_tenant_id_user_id_space_pk" PRIMARY KEY("tenant_id","user_id","space")
);
--> statement-breakpoint
CREATE TABLE "companion_persona_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"revision" integer NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "companion_personas" (
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"space" text NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "companion_personas_tenant_id_user_id_space_pk" PRIMARY KEY("tenant_id","user_id","space")
);
--> statement-breakpoint
ALTER TABLE "sessions" DROP CONSTRAINT "sessions_kind_workspace_check";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "profile" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "workspace_mode" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "companion_space" text;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "profile_snapshot" jsonb;--> statement-breakpoint
CREATE UNIQUE INDEX "companion_episodes_prompt_key" ON "companion_episodes" USING btree ("session_id","prompt_id");--> statement-breakpoint
CREATE INDEX "companion_episodes_owner_idx" ON "companion_episodes" USING btree ("tenant_id","user_id","space","id");--> statement-breakpoint
CREATE INDEX "companion_memories_owner_idx" ON "companion_memories" USING btree ("tenant_id","user_id","space");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_memory_events_revision_key" ON "companion_memory_events" USING btree ("tenant_id","user_id","space","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "companion_persona_events_revision_key" ON "companion_persona_events" USING btree ("tenant_id","user_id","space","revision");--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_kind_workspace_check" CHECK (((profile is null and ((kind is null and session_role is null and workspace_uri is not null) or (kind = 'chat' and session_role in ('main', 'side') and scope = 'personal' and scope_id is null) or (kind = 'work' and session_role = 'task' and workspace_uri is not null))) or (kind = 'chat' and profile in ('professional','companion') and session_role in ('main','side') and ((profile = 'professional' and workspace_mode in ('auto','selected') and workspace_uri is not null and companion_space is null) or (profile = 'companion' and session_role = 'side' and workspace_mode = 'none' and workspace_uri is null and scope = 'personal' and scope_id is null and companion_space ~ '^[a-zA-Z0-9_-]{1,64}$' and profile_snapshot is not null)))) is true);
--> statement-breakpoint
CREATE TRIGGER companion_memory_events_append_only BEFORE UPDATE OR DELETE ON companion_memory_events
FOR EACH ROW EXECUTE FUNCTION forbid_assistant_history_mutation();
--> statement-breakpoint
CREATE TRIGGER companion_persona_events_append_only BEFORE UPDATE OR DELETE ON companion_persona_events
FOR EACH ROW EXECUTE FUNCTION forbid_assistant_history_mutation();
