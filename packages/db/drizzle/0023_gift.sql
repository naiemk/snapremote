ALTER TABLE "cart_deliveries" ADD COLUMN "gift_card" text;--> statement-breakpoint
ALTER TABLE "cart_deliveries" ADD COLUMN "hide_prices" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "gift_card" text;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "hide_prices" boolean DEFAULT false NOT NULL;