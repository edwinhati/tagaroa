CREATE TABLE "hr"."company_subsidiary" (
	"company" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	CONSTRAINT "company_subsidiary_organization_id_unique" UNIQUE("organization_id")
);
--> statement-breakpoint
CREATE TABLE "hr"."department_unit" (
	"department" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "department_unit_team_id_unique" UNIQUE("team_id")
);
--> statement-breakpoint
ALTER TABLE "hr"."employee_account" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "hr"."employee_account" ADD COLUMN "team_id" text;--> statement-breakpoint
ALTER TABLE "hr"."company_subsidiary" ADD CONSTRAINT "company_subsidiary_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr"."department_unit" ADD CONSTRAINT "department_unit_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "auth"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr"."employee_account" ADD CONSTRAINT "employee_account_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr"."employee_account" ADD CONSTRAINT "employee_account_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "auth"."team"("id") ON DELETE set null ON UPDATE no action;