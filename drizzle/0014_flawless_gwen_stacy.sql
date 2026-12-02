ALTER TABLE "mail_accounts" ADD COLUMN "default_signature_id" text;--> statement-breakpoint
ALTER TABLE "mail_signatures" ADD COLUMN "html" text;