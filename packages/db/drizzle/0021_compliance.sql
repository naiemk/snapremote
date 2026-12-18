CREATE TABLE "policy_acceptances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "policy_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"version" text NOT NULL,
	"summary" text,
	"effective_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sanctions_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list_name" text NOT NULL,
	"name" text NOT NULL,
	"normalized" text NOT NULL,
	"skeleton" text DEFAULT '' NOT NULL,
	"country" text,
	"source_ref" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screening_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_name" text NOT NULL,
	"matched_entry_id" uuid,
	"matched_name" text NOT NULL,
	"list_name" text NOT NULL,
	"score" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	"resolution_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "screening_checks_status_chk" CHECK ("screening_checks"."status" in ('open','cleared','confirmed'))
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "compliance_hold" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "policy_acceptances" ADD CONSTRAINT "policy_acceptances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_checks" ADD CONSTRAINT "screening_checks_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_checks" ADD CONSTRAINT "screening_checks_matched_entry_id_sanctions_entries_id_fk" FOREIGN KEY ("matched_entry_id") REFERENCES "public"."sanctions_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "policy_acceptances_uq" ON "policy_acceptances" USING btree ("user_id","kind","version");--> statement-breakpoint
CREATE UNIQUE INDEX "policy_versions_kind_version_uq" ON "policy_versions" USING btree ("kind","version");--> statement-breakpoint
CREATE INDEX "sanctions_entries_list_idx" ON "sanctions_entries" USING btree ("list_name","active");--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "sanctions_entries_normalized_trgm" ON "sanctions_entries" USING gin ("normalized" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "sanctions_entries_skeleton_trgm" ON "sanctions_entries" USING gin ("skeleton" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "screening_checks_status_idx" ON "screening_checks" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "screening_checks_order_idx" ON "screening_checks" USING btree ("order_id");--> statement-breakpoint
INSERT INTO "policy_versions" ("kind", "version", "summary") VALUES
	('terms', '2026-01', 'Terms of service'),
	('privacy', '2026-01', 'Privacy policy'),
	('refunds', '2026-01', 'Refund policy'),
	('attestation', '2026-01', 'Personal, non-commercial use attestation');
--> statement-breakpoint
INSERT INTO "sanctions_entries" ("list_name", "name", "normalized", "skeleton", "country", "source_ref") VALUES
	('DEMO-FAKE', 'Testov Sanctioned', 'sanctioned testov', 'snctnd tstv', NULL, 'fake-001'),
	('DEMO-FAKE', 'Fake Listed Person', 'fake listed person', 'fk lstd prsn', NULL, 'fake-002'),
	('DEMO-FAKE', 'Kaveh Testzadeh', 'kaveh testzadeh', 'kvh tstzdh', NULL, 'fake-003');
