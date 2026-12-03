ALTER TABLE "netbird"."account_link" DROP CONSTRAINT "account_link_user_id_unique";--> statement-breakpoint
CREATE INDEX "account_link_user_id" ON "netbird"."account_link" USING btree ("user_id");