CREATE TABLE "monitor_incidents" (
	"id" text PRIMARY KEY NOT NULL,
	"monitor_id" text NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"severity" text NOT NULL,
	"title" text NOT NULL,
	"detail" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "monitor_checks" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "keyword" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "slow_ms" integer DEFAULT 4000 NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "slow_streak" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "content_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "final_url" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ips" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "nameservers" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "scripts" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "server" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_issuer" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_trusted" boolean;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "timing" jsonb;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "findings" jsonb;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "grade" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "deep_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "exposure_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "monitor_incidents" ADD CONSTRAINT "monitor_incidents_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incidents_monitor_idx" ON "monitor_incidents" USING btree ("monitor_id","started_at");