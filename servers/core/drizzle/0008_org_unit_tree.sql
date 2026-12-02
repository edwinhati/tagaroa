ALTER TABLE "auth"."team" ADD COLUMN "parent_team_id" text;--> statement-breakpoint
ALTER TABLE "auth"."team" ADD COLUMN "kind" text DEFAULT 'team' NOT NULL;--> statement-breakpoint
ALTER TABLE "auth"."team" ADD CONSTRAINT "team_parent_team_id_team_id_fk" FOREIGN KEY ("parent_team_id") REFERENCES "auth"."team"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_parentTeamId_idx" ON "auth"."team" USING btree ("parent_team_id");--> statement-breakpoint
ALTER TABLE "auth"."team" ADD CONSTRAINT "team_kind_check" CHECK ("auth"."team"."kind" in ('division', 'department', 'team'));--> statement-breakpoint
ALTER TABLE "auth"."team" ADD CONSTRAINT "team_parent_not_self" CHECK ("auth"."team"."parent_team_id" <> "auth"."team"."id");