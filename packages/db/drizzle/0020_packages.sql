CREATE TABLE "package_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"qty" integer NOT NULL,
	"kind" text DEFAULT 'core' NOT NULL,
	"category_id" uuid,
	"unit_cost_irr" bigint,
	CONSTRAINT "package_items_qty_chk" CHECK ("package_items"."qty" > 0),
	CONSTRAINT "package_items_kind_chk" CHECK ("package_items"."kind" in ('core','flexible')),
	CONSTRAINT "package_items_cost_chk" CHECK ("package_items"."unit_cost_irr" is null or "package_items"."unit_cost_irr" >= 0)
);
--> statement-breakpoint
CREATE TABLE "package_plan_prices" (
	"plan_id" uuid NOT NULL,
	"country_code" text NOT NULL,
	"currency" char(3) NOT NULL,
	"price_minor" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "package_plan_prices_plan_id_country_code_pk" PRIMARY KEY("plan_id","country_code"),
	CONSTRAINT "package_plan_prices_currency_fmt_chk" CHECK ("package_plan_prices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "package_plan_prices_price_chk" CHECK ("package_plan_prices"."price_minor" > 0)
);
--> statement-breakpoint
CREATE TABLE "package_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"size" text NOT NULL,
	"tier" text NOT NULL,
	"cadence" text NOT NULL,
	"status" "product_status" DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "package_plans_size_chk" CHECK ("package_plans"."size" in ('single','couple','family','large')),
	CONSTRAINT "package_plans_tier_chk" CHECK ("package_plans"."tier" in ('basic','standard','premium')),
	CONSTRAINT "package_plans_cadence_chk" CHECK ("package_plans"."cadence" in ('weekly','monthly'))
);
--> statement-breakpoint
CREATE TABLE "package_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"status" "product_status" DEFAULT 'draft' NOT NULL,
	"notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"category_budgets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cart_deliveries" ADD COLUMN "package_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "deliveries" ADD COLUMN "discount_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "package_version_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "package_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_version_id_package_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."package_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_variant_id_product_variants_id_fk" FOREIGN KEY ("variant_id") REFERENCES "public"."product_variants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_items" ADD CONSTRAINT "package_items_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_plan_prices" ADD CONSTRAINT "package_plan_prices_plan_id_package_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."package_plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_plan_prices" ADD CONSTRAINT "package_plan_prices_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "package_versions" ADD CONSTRAINT "package_versions_plan_id_package_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."package_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "package_items_version_variant_uq" ON "package_items" USING btree ("version_id","variant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "package_plans_slug_uq" ON "package_plans" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "package_versions_plan_week_uq" ON "package_versions" USING btree ("plan_id","week_start");--> statement-breakpoint
CREATE INDEX "package_versions_status_idx" ON "package_versions" USING btree ("status","week_start");--> statement-breakpoint
ALTER TABLE "cart_deliveries" ADD CONSTRAINT "cart_deliveries_package_plan_id_package_plans_id_fk" FOREIGN KEY ("package_plan_id") REFERENCES "public"."package_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_package_version_id_package_versions_id_fk" FOREIGN KEY ("package_version_id") REFERENCES "public"."package_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_package_plan_id_package_plans_id_fk" FOREIGN KEY ("package_plan_id") REFERENCES "public"."package_plans"("id") ON DELETE no action ON UPDATE no action;