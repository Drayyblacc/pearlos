CREATE TABLE "site_changes" (
	"id" text PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL,
	"site" text NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"risk" text DEFAULT 'low' NOT NULL,
	"needs_backup" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"backup_method" text,
	"log" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result" text,
	"proposed_by" text DEFAULT 'system' NOT NULL,
	"approved_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "site_snapshots" (
	"package_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"type" text,
	"data" jsonb NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_secret" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_backup" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "totp_last_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "site_changes" ADD CONSTRAINT "site_changes_approved_by_id_users_id_fk" FOREIGN KEY ("approved_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "site_changes_status_idx" ON "site_changes" USING btree ("status");--> statement-breakpoint
CREATE INDEX "site_changes_package_idx" ON "site_changes" USING btree ("package_id");