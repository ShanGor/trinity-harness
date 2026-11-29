ALTER TABLE "users" ADD COLUMN "credential_version" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "disabled" boolean DEFAULT false NOT NULL;