CREATE TABLE "work_channel_cursors" (
	"destination" text PRIMARY KEY NOT NULL,
	"cursor" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_channel_replies" (
	"destination" text NOT NULL,
	"external_id" text NOT NULL,
	"notice_id" uuid NOT NULL,
	CONSTRAINT "work_channel_replies_destination_external_id_pk" PRIMARY KEY("destination","external_id")
);
