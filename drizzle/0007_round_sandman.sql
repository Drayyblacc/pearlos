ALTER TABLE "mail_accounts" ADD COLUMN "scope" "scope" DEFAULT 'PERSONAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "shared_with" text[] DEFAULT '{}' NOT NULL;