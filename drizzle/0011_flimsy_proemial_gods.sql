ALTER TABLE "privacy_findings" ADD COLUMN "owner_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "privacy_findings" ADD CONSTRAINT "privacy_findings_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "privacy_finding_owner_idx" ON "privacy_findings" USING btree ("owner_id");