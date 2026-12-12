CREATE TABLE "artifact_delivery_references" (
	"delivery_kind" text NOT NULL,
	"delivery_id" text NOT NULL,
	"artifact_id" uuid NOT NULL,
	CONSTRAINT "artifact_delivery_references_delivery_kind_delivery_id_artifact_id_pk" PRIMARY KEY("delivery_kind","delivery_id","artifact_id"),
	CONSTRAINT "artifact_delivery_kind" CHECK ("artifact_delivery_references"."delivery_kind" in ('outbox','telegram_reply'))
);
--> statement-breakpoint
CREATE TABLE "artifact_lineages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"purge_after" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "artifact_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lineage_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"version" bigint NOT NULL,
	"hash" text NOT NULL,
	"size" bigint NOT NULL,
	"mime_type" text NOT NULL,
	"source_path" text NOT NULL,
	"source_workspace_revision_id" uuid,
	"source" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"purged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "workspace_catalog" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_uri" text NOT NULL,
	"latest_revision_id" uuid,
	"latest_durable_revision_id" uuid,
	"next_sequence" bigint DEFAULT 1 NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_revision_objects" (
	"revision_id" uuid NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "workspace_revision_objects_revision_id_hash_pk" PRIMARY KEY("revision_id","hash")
);
--> statement-breakpoint
CREATE TABLE "workspace_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"sequence" bigint NOT NULL,
	"operation_id" uuid NOT NULL,
	"source" jsonb NOT NULL,
	"state" text NOT NULL,
	"manifest_hash" text,
	"manifest_uri" text,
	"changes_uri" text,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"committed_at" timestamp with time zone,
	"durable_at" timestamp with time zone,
	"failure_code" text,
	"offload_attempts" integer DEFAULT 0 NOT NULL,
	"offload_after" timestamp with time zone,
	CONSTRAINT "workspace_revision_state" CHECK ("workspace_revisions"."state" in ('committing','local_committed','durable','failed'))
);
--> statement-breakpoint
ALTER TABLE "private_message_outbox" ADD COLUMN "artifact_revisions" jsonb;--> statement-breakpoint
ALTER TABLE "telegram_chat_turns" ADD COLUMN "artifact_revisions" jsonb;--> statement-breakpoint
CREATE INDEX "artifact_delivery_artifact" ON "artifact_delivery_references" USING btree ("artifact_id");--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_lineage_path" ON "artifact_lineages" USING btree ("workspace_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_revision_version" ON "artifact_revisions" USING btree ("lineage_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_revision_operation" ON "artifact_revisions" USING btree ("workspace_id","operation_id","source_path");--> statement-breakpoint
CREATE INDEX "artifact_revision_workspace" ON "artifact_revisions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "artifact_revision_hash" ON "artifact_revisions" USING btree ("workspace_id","hash");--> statement-breakpoint
CREATE INDEX "artifact_revision_gc" ON "artifact_revisions" USING btree ("purge_after","purged_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_catalog_identity" ON "workspace_catalog" USING btree ("tenant_id","workspace_uri");--> statement-breakpoint
CREATE INDEX "workspace_revision_object_hash" ON "workspace_revision_objects" USING btree ("hash");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_revision_sequence" ON "workspace_revisions" USING btree ("workspace_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_revision_operation" ON "workspace_revisions" USING btree ("workspace_id","operation_id");--> statement-breakpoint
CREATE INDEX "workspace_revision_catalog" ON "workspace_revisions" USING btree ("workspace_id","sequence");--> statement-breakpoint
CREATE INDEX "workspace_revision_offload" ON "workspace_revisions" USING btree ("state","offload_after");