CREATE TABLE "dd_collections" (
	"id" text PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"client_id" text NOT NULL,
	"amount" double precision NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"intent_id" text,
	"failure" text,
	"asked_by" text DEFAULT '' NOT NULL,
	"approved_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "direct_debits" (
	"id" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"session_id" text,
	"session_url" text,
	"session_expires" timestamp with time zone,
	"payment_method_id" text,
	"mandate_id" text,
	"last4" text,
	"note" text,
	"created_by" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "direct_debits_client_id_unique" UNIQUE("client_id")
);
--> statement-breakpoint
ALTER TABLE "dd_collections" ADD CONSTRAINT "dd_collections_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dd_collections" ADD CONSTRAINT "dd_collections_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "direct_debits" ADD CONSTRAINT "direct_debits_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dd_collections_invoice_idx" ON "dd_collections" USING btree ("invoice_id");