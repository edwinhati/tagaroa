CREATE SCHEMA "netbird";
--> statement-breakpoint
CREATE TABLE "netbird"."account_link" (
	"user_id" text PRIMARY KEY NOT NULL,
	"netbird_user_id" text NOT NULL,
	"blocked" boolean DEFAULT false NOT NULL,
	"linked_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "account_link_netbird_user_id_unique" UNIQUE("netbird_user_id")
);
--> statement-breakpoint
CREATE TABLE "netbird"."group_assignment" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"team_id" text,
	"group_id" text NOT NULL,
	CONSTRAINT "group_assignment_scope_group" UNIQUE NULLS NOT DISTINCT("organization_id","team_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "netbird"."sync_status" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"succeeded_at" timestamp,
	"failed_at" timestamp,
	"failure" text
);
--> statement-breakpoint
ALTER TABLE "netbird"."account_link" ADD CONSTRAINT "account_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "netbird"."group_assignment" ADD CONSTRAINT "group_assignment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "netbird"."group_assignment" ADD CONSTRAINT "group_assignment_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "auth"."team"("id") ON DELETE cascade ON UPDATE no action;