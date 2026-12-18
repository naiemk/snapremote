CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE TABLE "product_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" char(2) NOT NULL,
	"locale" text DEFAULT 'en' NOT NULL,
	"text" text NOT NULL,
	"details" text,
	"contact" text,
	"user_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "product_requests_status_chk" CHECK ("product_requests"."status" in ('open','done','declined'))
);
--> statement-breakpoint
CREATE TABLE "product_search_index" (
	"product_id" uuid PRIMARY KEY NOT NULL,
	"doc" text NOT NULL,
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_queries" (
	"country_code" char(2) NOT NULL,
	"query" text NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_queries_country_code_query_pk" PRIMARY KEY("country_code","query")
);
--> statement-breakpoint
CREATE TABLE "search_synonyms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"term" text NOT NULL,
	"alias" text NOT NULL,
	"kind" text DEFAULT 'synonym' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_synonyms_kind_chk" CHECK ("search_synonyms"."kind" in ('synonym','transliteration')),
	CONSTRAINT "search_synonyms_distinct_chk" CHECK ("search_synonyms"."term" <> "search_synonyms"."alias")
);
--> statement-breakpoint
ALTER TABLE "product_requests" ADD CONSTRAINT "product_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_search_index" ADD CONSTRAINT "product_search_index_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_requests_idem_uq" ON "product_requests" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "product_requests_status_idx" ON "product_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "search_queries_popular_idx" ON "search_queries" USING btree ("country_code","hits");--> statement-breakpoint
CREATE UNIQUE INDEX "search_synonyms_pair_uq" ON "search_synonyms" USING btree ("term","alias");--> statement-breakpoint
CREATE INDEX "search_synonyms_alias_idx" ON "search_synonyms" USING btree ("alias");--> statement-breakpoint
CREATE INDEX "product_search_index_trgm_idx" ON "product_search_index" USING gin ("doc" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "product_search_index_fts_idx" ON "product_search_index" USING gin (to_tsvector('simple', "doc"));
