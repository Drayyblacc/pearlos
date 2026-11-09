CREATE TABLE "plans" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"description" text NOT NULL,
	"amount" double precision NOT NULL,
	"quantity" double precision DEFAULT 1 NOT NULL,
	"currency" text DEFAULT 'GBP' NOT NULL,
	"interval" text DEFAULT 'monthly' NOT NULL,
	"next_date" timestamp with time zone NOT NULL,
	"due_days" integer DEFAULT 14 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "queue_items" (
	"id" text PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"mail_account_id" text,
	"external_id" text,
	"from_name" text,
	"from_email" text,
	"subject" text,
	"body" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client_id" text,
	"invoice_id" text,
	"category" text,
	"urgency" text,
	"summary" text,
	"spam" boolean DEFAULT false NOT NULL,
	"draft_to" text,
	"draft_cc" text,
	"draft_subject" text,
	"draft_body" text,
	"in_reply_to" text,
	"references" text,
	"ai_model" text,
	"error" text,
	"handled_by" text,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routines" (
	"key" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"every_minutes" integer,
	"at_time" text,
	"weekday" integer,
	"last_run_at" timestamp with time zone,
	"last_status" text,
	"last_result" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "plan_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "stripe_link_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "stripe_link_url" text;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "signature" text;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "watch" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "last_uid" integer;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "uid_validity" text;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "mail_accounts" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_mail_account_id_mail_accounts_id_fk" FOREIGN KEY ("mail_account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_handled_by_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "queue_status_idx" ON "queue_items" USING btree ("status");--> statement-breakpoint
CREATE INDEX "queue_external_idx" ON "queue_items" USING btree ("external_id");