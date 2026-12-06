ALTER TABLE "private_message_bindings" ADD COLUMN "accepts_artifacts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "private_message_outbox" ADD COLUMN "artifacts" jsonb;