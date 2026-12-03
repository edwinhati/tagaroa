-- migration-guard: allow dropping a unique constraint only loosens it; the code before this reads several links per account (it just never makes them), and the sync is not yet switched on anywhere.
ALTER TABLE "netbird"."account_link" DROP CONSTRAINT "account_link_user_id_unique";--> statement-breakpoint
CREATE INDEX "account_link_user_id" ON "netbird"."account_link" USING btree ("user_id");