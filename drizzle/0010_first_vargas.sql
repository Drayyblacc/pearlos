CREATE TABLE "privacy_breaches" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"domain" text,
	"industry" text,
	"description" text,
	"breached_date" timestamp with time zone,
	"exposed_records" integer,
	"exposed_data" text[] DEFAULT '{}' NOT NULL,
	"password_risk" text,
	"verified" boolean DEFAULT false NOT NULL,
	"sensitive" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "privacy_events" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"direction" text,
	"channel" text,
	"actor" text NOT NULL,
	"subject" text,
	"body_enc" text,
	"sha256" text,
	"to_address" text,
	"from_address" text,
	"message_id" text,
	"in_reply_to" text,
	"meta" jsonb
);
--> statement-breakpoint
CREATE TABLE "privacy_exposures" (
	"id" text PRIMARY KEY NOT NULL,
	"identity_id" text NOT NULL,
	"breach_key" text,
	"breach_name" text NOT NULL,
	"data_classes" text[] DEFAULT '{}' NOT NULL,
	"password_risk" text,
	"xposed_year" integer,
	"xposed_records" integer,
	"industry" text,
	"domain" text,
	"severity" text DEFAULT 'warning' NOT NULL,
	"source" text NOT NULL,
	"raw" jsonb,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"resolved_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "privacy_findings" (
	"id" text PRIMARY KEY NOT NULL,
	"target_id" text NOT NULL,
	"identity_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"found" boolean DEFAULT true NOT NULL,
	"url" text,
	"detail" text,
	"how_found" text DEFAULT 'manual' NOT NULL,
	"request_id" text
);
--> statement-breakpoint
CREATE TABLE "privacy_identities" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"scope" "scope" DEFAULT 'PERSONAL' NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"value" text,
	"secret_enc" text,
	"mask" text,
	"normalised" text NOT NULL,
	"postcode" text,
	"valid_from" timestamp with time zone,
	"valid_to" timestamp with time zone,
	"current" boolean DEFAULT true NOT NULL,
	"monitor" boolean DEFAULT false NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_analytics_at" timestamp with time zone,
	"last_found_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"scope" "scope" DEFAULT 'PERSONAL' NOT NULL,
	"target_id" text,
	"target_name" text NOT NULL,
	"tag" text NOT NULL,
	"kind" text NOT NULL,
	"legal_basis" text NOT NULL,
	"identity_ids" text[] DEFAULT '{}' NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"draft_subject" text,
	"draft_body" text,
	"sent_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"extended_to" timestamp with time zone,
	"escalate_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"chase_count" integer DEFAULT 0 NOT NULL,
	"last_chase_at" timestamp with time zone,
	"overdue_notified_at" timestamp with time zone,
	"escalate_notified_at" timestamp with time zone,
	"outcome" text,
	"refused_reason" text,
	"verified_at" timestamp with time zone,
	"verified_result" text,
	"recheck_at" timestamp with time zone,
	"message_id" text,
	"thread_refs" text[] DEFAULT '{}' NOT NULL,
	"mail_account_id" text,
	"escalation_ref" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "privacy_requests_tag_unique" UNIQUE("tag")
);
--> statement-breakpoint
CREATE TABLE "privacy_sweeps" (
	"id" text PRIMARY KEY NOT NULL,
	"identity_id" text,
	"provider" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ok" boolean DEFAULT false NOT NULL,
	"code" integer,
	"found" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "privacy_targets" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"website" text,
	"jurisdiction" text DEFAULT 'UK' NOT NULL,
	"category" text NOT NULL,
	"method" text DEFAULT 'web_form' NOT NULL,
	"contact_email" text,
	"dpo_email" text,
	"form_url" text,
	"postal_address" text,
	"privacy_policy_url" text,
	"contact_verified_at" timestamp with time zone,
	"legal_basis" text DEFAULT 'uk_gdpr_17' NOT NULL,
	"root_cause" boolean DEFAULT false NOT NULL,
	"requires_id" boolean DEFAULT false NOT NULL,
	"response_days" integer DEFAULT 30 NOT NULL,
	"regulator" text DEFAULT 'ICO' NOT NULL,
	"recheck_days" integer DEFAULT 180,
	"priority" integer DEFAULT 50 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "privacy_targets_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "privacy_events" ADD CONSTRAINT "privacy_events_request_id_privacy_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."privacy_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_exposures" ADD CONSTRAINT "privacy_exposures_identity_id_privacy_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."privacy_identities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_findings" ADD CONSTRAINT "privacy_findings_target_id_privacy_targets_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."privacy_targets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_findings" ADD CONSTRAINT "privacy_findings_identity_id_privacy_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."privacy_identities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_findings" ADD CONSTRAINT "privacy_findings_request_id_privacy_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."privacy_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_identities" ADD CONSTRAINT "privacy_identities_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_target_id_privacy_targets_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."privacy_targets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_mail_account_id_mail_accounts_id_fk" FOREIGN KEY ("mail_account_id") REFERENCES "public"."mail_accounts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_sweeps" ADD CONSTRAINT "privacy_sweeps_identity_id_privacy_identities_id_fk" FOREIGN KEY ("identity_id") REFERENCES "public"."privacy_identities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "privacy_event_request_idx" ON "privacy_events" USING btree ("request_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_exposure_unique_idx" ON "privacy_exposures" USING btree ("identity_id","breach_name");--> statement-breakpoint
CREATE INDEX "privacy_exposure_identity_idx" ON "privacy_exposures" USING btree ("identity_id");--> statement-breakpoint
CREATE INDEX "privacy_finding_target_idx" ON "privacy_findings" USING btree ("target_id","at");--> statement-breakpoint
CREATE INDEX "privacy_identity_owner_idx" ON "privacy_identities" USING btree ("owner_id","kind");--> statement-breakpoint
CREATE UNIQUE INDEX "privacy_identity_unique_idx" ON "privacy_identities" USING btree ("owner_id","kind","normalised");--> statement-breakpoint
CREATE INDEX "privacy_request_status_idx" ON "privacy_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "privacy_request_due_idx" ON "privacy_requests" USING btree ("due_at");--> statement-breakpoint
CREATE INDEX "privacy_request_escalate_idx" ON "privacy_requests" USING btree ("escalate_at");--> statement-breakpoint
CREATE INDEX "privacy_request_owner_idx" ON "privacy_requests" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "privacy_sweep_at_idx" ON "privacy_sweeps" USING btree ("provider","at");--> statement-breakpoint
CREATE INDEX "privacy_sweep_identity_idx" ON "privacy_sweeps" USING btree ("identity_id","at");--> statement-breakpoint
CREATE INDEX "privacy_target_category_idx" ON "privacy_targets" USING btree ("category");--> statement-breakpoint
CREATE INDEX "privacy_target_priority_idx" ON "privacy_targets" USING btree ("active","priority");