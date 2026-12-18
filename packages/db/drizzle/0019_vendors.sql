CREATE TABLE "fulfillment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"attempt_no" integer NOT NULL,
	"expected_cost_irr_minor" bigint,
	"vendor_ref" text,
	"message_text" text NOT NULL,
	"placed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fulfillment_attempts_cost_chk" CHECK ("fulfillment_attempts"."expected_cost_irr_minor" is null or "fulfillment_attempts"."expected_cost_irr_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_captures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"delivery_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"vendor_id" uuid,
	"media_id" uuid NOT NULL,
	"products_irr_minor" bigint NOT NULL,
	"vendor_fee_irr_minor" bigint DEFAULT 0 NOT NULL,
	"estimated_irr_minor" bigint,
	"fx_irr_per_major" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"cogs_products_minor" bigint NOT NULL,
	"cogs_fee_minor" bigint NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_captures_amounts_chk" CHECK ("receipt_captures"."products_irr_minor" >= 0 and "receipt_captures"."vendor_fee_irr_minor" >= 0 and "receipt_captures"."fx_irr_per_major" > 0 and "receipt_captures"."cogs_products_minor" >= 0 and "receipt_captures"."cogs_fee_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_id" uuid NOT NULL,
	"order_item_id" uuid,
	"description" text NOT NULL,
	"qty" integer NOT NULL,
	"weight_grams" integer,
	"cost_irr_minor" bigint NOT NULL,
	CONSTRAINT "receipt_lines_chk" CHECK ("receipt_lines"."qty" > 0 and "receipt_lines"."cost_irr_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "contact_name" text;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "contact_handle" text;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "channel" text DEFAULT 'phone' NOT NULL;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "area_slugs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "delivery_fee_irr_minor" bigint;--> statement-breakpoint
ALTER TABLE "vendors" ADD COLUMN "reliability_score" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "fulfillment_attempts" ADD CONSTRAINT "fulfillment_attempts_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_attempts" ADD CONSTRAINT "fulfillment_attempts_task_id_fulfillment_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."fulfillment_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_attempts" ADD CONSTRAINT "fulfillment_attempts_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfillment_attempts" ADD CONSTRAINT "fulfillment_attempts_placed_by_users_id_fk" FOREIGN KEY ("placed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_captures" ADD CONSTRAINT "receipt_captures_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_captures" ADD CONSTRAINT "receipt_captures_task_id_fulfillment_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."fulfillment_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_captures" ADD CONSTRAINT "receipt_captures_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_captures" ADD CONSTRAINT "receipt_captures_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_captures" ADD CONSTRAINT "receipt_captures_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_receipt_id_receipt_captures_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipt_captures"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD CONSTRAINT "receipt_lines_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fulfillment_attempts_delivery_no_uq" ON "fulfillment_attempts" USING btree ("delivery_id","attempt_no");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_captures_delivery_uq" ON "receipt_captures" USING btree ("delivery_id");--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_reliability_chk" CHECK ("vendors"."reliability_score" between 0 and 100);--> statement-breakpoint
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_fee_chk" CHECK ("vendors"."delivery_fee_irr_minor" is null or "vendors"."delivery_fee_irr_minor" >= 0);