CREATE TABLE "quarantine" (
	"id" text PRIMARY KEY NOT NULL,
	"package_id" text NOT NULL,
	"site" text NOT NULL,
	"path" text NOT NULL,
	"held_at" text NOT NULL,
	"signature" text DEFAULT '' NOT NULL,
	"size" integer,
	"sha256" text,
	"signs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'held' NOT NULL,
	"moved_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" text
);
--> statement-breakpoint
CREATE INDEX "quarantine_package_idx" ON "quarantine" USING btree ("package_id");