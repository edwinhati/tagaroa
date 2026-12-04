CREATE TABLE "hr"."sync_status" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"succeeded_at" timestamp,
	"failed_at" timestamp,
	"failure" text
);
