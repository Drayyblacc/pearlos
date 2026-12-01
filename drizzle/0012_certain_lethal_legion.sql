ALTER TABLE "privacy_identities" ADD COLUMN "leaked_fields" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "privacy_identities" ADD COLUMN "leak_records" integer;