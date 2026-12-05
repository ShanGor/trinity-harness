CREATE TABLE "work_notification_deliveries" (
	"notice_id" uuid NOT NULL,
	"destination" text NOT NULL,
	"state" text NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"receipt" text,
	CONSTRAINT "work_notification_deliveries_notice_id_destination_pk" PRIMARY KEY("notice_id","destination"),
	CONSTRAINT "work_notification_state" CHECK ("work_notification_deliveries"."state" in ('queued','dispatching','accepted','failed','cancelled','unknown'))
);
--> statement-breakpoint
CREATE INDEX "work_notification_due" ON "work_notification_deliveries" USING btree ("destination","state","due_at");