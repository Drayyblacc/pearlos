CREATE TABLE "fx_rates" (
	"id" text PRIMARY KEY NOT NULL,
	"day" text NOT NULL,
	"currency" text NOT NULL,
	"home" text NOT NULL,
	"rate" double precision NOT NULL,
	"source" text DEFAULT 'ECB' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "home_amount" double precision;--> statement-breakpoint
CREATE UNIQUE INDEX "fx_rates_day_currency_home" ON "fx_rates" USING btree ("day","currency","home");