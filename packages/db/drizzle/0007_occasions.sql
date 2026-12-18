CREATE TABLE "content_page_products" (
	"page_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "content_page_products_page_id_product_id_pk" PRIMARY KEY("page_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "content_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"slug" text NOT NULL,
	"title" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"body" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"hero_emoji" text,
	"country_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"publish_at" timestamp with time zone,
	"unpublish_at" timestamp with time zone,
	"deadline_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_pages_kind_chk" CHECK ("content_pages"."kind" in ('occasion','page')),
	CONSTRAINT "content_pages_status_chk" CHECK ("content_pages"."status" in ('draft','published')),
	CONSTRAINT "content_pages_window_chk" CHECK ("content_pages"."unpublish_at" is null or "content_pages"."publish_at" is null or "content_pages"."unpublish_at" > "content_pages"."publish_at")
);
--> statement-breakpoint
ALTER TABLE "content_page_products" ADD CONSTRAINT "content_page_products_page_id_content_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."content_pages"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "content_page_products" ADD CONSTRAINT "content_page_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "content_page_products_product_idx" ON "content_page_products" USING btree ("product_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "content_pages_kind_slug_uq" ON "content_pages" USING btree ("kind","slug");
