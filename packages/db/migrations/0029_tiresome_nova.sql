ALTER TABLE "schedule_occurrences" ADD COLUMN "task_push_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schedule_occurrences" ADD COLUMN "task_push_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "schedule_task_push_due" ON "schedule_occurrences" USING btree ("task_push_after");