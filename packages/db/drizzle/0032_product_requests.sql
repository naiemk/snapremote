ALTER TABLE "product_requests" DROP CONSTRAINT "product_requests_status_chk";--> statement-breakpoint
ALTER TABLE "product_requests" ALTER COLUMN "status" SET DEFAULT 'new';--> statement-breakpoint
UPDATE "product_requests" SET "status" = 'new' WHERE "status" = 'open';--> statement-breakpoint
UPDATE "product_requests" SET "status" = 'added' WHERE "status" = 'done';--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "kind" text DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "quantity" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "whatsapp" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "source" text DEFAULT 'search' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "query" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "linked_product_id" uuid;--> statement-breakpoint
ALTER TABLE "product_requests" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "product_requests" ALTER COLUMN "country_code" DROP NOT NULL;--> statement-breakpoint
UPDATE "product_requests" SET "updated_at" = "created_at";--> statement-breakpoint
ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_linked_product_id_products_id_fk" FOREIGN KEY ("linked_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_requests_kind_idx" ON "product_requests" USING btree ("kind","created_at");--> statement-breakpoint
ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_kind_chk" CHECK ("product_requests"."kind" in ('product','contact'));--> statement-breakpoint
ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_source_chk" CHECK ("product_requests"."source" in ('landing','search','chatbot','contact','app'));--> statement-breakpoint
ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_status_chk" CHECK ("product_requests"."status" in ('new','reviewing','added','declined'));