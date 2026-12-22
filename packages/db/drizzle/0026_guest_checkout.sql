ALTER TABLE "orders" ADD COLUMN "receipt_email" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "is_anonymous" boolean DEFAULT false NOT NULL;