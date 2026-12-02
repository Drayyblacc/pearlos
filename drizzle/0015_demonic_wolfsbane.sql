ALTER TABLE "invoice_items" ADD COLUMN "detail" text;--> statement-breakpoint
ALTER TABLE "invoice_items" ADD COLUMN "period" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "terms" text;