CREATE TABLE "guest_claim_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"guest_user_id" uuid NOT NULL,
	"receipt_email" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "receipt_email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_anonymous" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "guest_claim_tokens" ADD CONSTRAINT "guest_claim_tokens_guest_user_id_users_id_fk" FOREIGN KEY ("guest_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_claim_tokens" ADD CONSTRAINT "guest_claim_tokens_used_by_users_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_claim_tokens_hash_uq" ON "guest_claim_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "guest_claim_tokens_guest_idx" ON "guest_claim_tokens" USING btree ("guest_user_id");--> statement-breakpoint
CREATE INDEX "orders_receipt_email_idx" ON "orders" USING btree (lower("receipt_email")) WHERE "orders"."receipt_email" is not null;