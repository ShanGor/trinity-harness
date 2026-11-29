CREATE TABLE "personal_work_updates" (
	"session_id" uuid PRIMARY KEY NOT NULL,
	"notice_id" uuid NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"read_at" timestamp with time zone,
	"push_after" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "personal_work_updates_notice_id_unique" UNIQUE("notice_id")
);
--> statement-breakpoint
CREATE INDEX "work_updates_owner" ON "personal_work_updates" USING btree ("tenant_id","user_id","at");--> statement-breakpoint
CREATE INDEX "work_updates_push_due" ON "personal_work_updates" USING btree ("push_after");