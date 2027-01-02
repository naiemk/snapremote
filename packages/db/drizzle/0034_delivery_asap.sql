ALTER TABLE "cart_deliveries" ADD COLUMN "asap" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "asap" boolean DEFAULT false NOT NULL;