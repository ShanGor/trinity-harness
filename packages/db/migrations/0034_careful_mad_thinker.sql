CREATE TABLE "web_research_binding_operations" (
	"tenant_id" uuid NOT NULL,
	"operation_id" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	CONSTRAINT "web_research_binding_operations_tenant_id_operation_id_pk" PRIMARY KEY("tenant_id","operation_id")
);
--> statement-breakpoint
CREATE TABLE "web_research_bindings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"provider" text DEFAULT 'deepseek' NOT NULL,
	"connection_id" uuid NOT NULL,
	"rate_limit_group" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"revision" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_research_provider_valid" CHECK ("web_research_bindings"."provider" = 'deepseek')
);
--> statement-breakpoint
CREATE TABLE "web_research_rate_windows" (
	"rate_limit_group" text NOT NULL,
	"operation" text NOT NULL,
	"window_start" bigint NOT NULL,
	"request_count" integer NOT NULL,
	CONSTRAINT "web_research_rate_windows_rate_limit_group_operation_window_start_pk" PRIMARY KEY("rate_limit_group","operation","window_start"),
	CONSTRAINT "web_research_rate_operation_valid" CHECK ("web_research_rate_windows"."operation" in ('search', 'fetch')),
	CONSTRAINT "web_research_rate_count_valid" CHECK ("web_research_rate_windows"."request_count" > 0)
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "web_research_provider" text;--> statement-breakpoint
ALTER TABLE "web_research_binding_operations" ADD CONSTRAINT "web_research_binding_operations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_research_bindings" ADD CONSTRAINT "web_research_bindings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;