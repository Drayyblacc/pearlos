ALTER TABLE "conversations" ADD COLUMN "shared_with" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "author_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "messages" m SET "author_id" = c."user_id" FROM "conversations" c WHERE m."conversation_id" = c."id" AND m."role" = 'user' AND m."author_id" IS NULL;
