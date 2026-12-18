CREATE TABLE "care_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ref" text NOT NULL,
	"user_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"delivery_id" uuid,
	"order_item_id" uuid,
	"category" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"subject" text NOT NULL,
	"assignee_id" uuid,
	"resolution" text,
	"resolution_note" text,
	"resolution_key" text,
	"refund_id" uuid,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_issues_status_chk" CHECK ("care_issues"."status" in ('open','in_progress','resolved')),
	CONSTRAINT "care_issues_category_chk" CHECK ("care_issues"."category" in ('wrong_item','damaged','missing','late','quality','other')),
	CONSTRAINT "care_issues_resolution_chk" CHECK ("care_issues"."resolution" is null or "care_issues"."resolution" in ('refund','no_action','other'))
);
--> statement-breakpoint
CREATE TABLE "care_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"issue_id" uuid NOT NULL,
	"author_kind" text NOT NULL,
	"author_id" uuid,
	"body" text NOT NULL,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"internal" boolean DEFAULT false NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "care_messages_author_chk" CHECK ("care_messages"."author_kind" in ('buyer','staff'))
);
--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_assignee_id_users_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_refund_id_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_issues" ADD CONSTRAINT "care_issues_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_messages" ADD CONSTRAINT "care_messages_issue_id_care_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."care_issues"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "care_messages" ADD CONSTRAINT "care_messages_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "care_issues_ref_uq" ON "care_issues" USING btree ("ref");--> statement-breakpoint
CREATE UNIQUE INDEX "care_issues_user_idem_uq" ON "care_issues" USING btree ("user_id","idempotency_key") WHERE "care_issues"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "care_issues_user_idx" ON "care_issues" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "care_issues_status_idx" ON "care_issues" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "care_issues_order_idx" ON "care_issues" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "care_messages_issue_idx" ON "care_messages" USING btree ("issue_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "care_messages_idem_uq" ON "care_messages" USING btree ("issue_id","idempotency_key") WHERE "care_messages"."idempotency_key" is not null;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "care_issue_id" uuid;--> statement-breakpoint
CREATE INDEX "refunds_care_issue_idx" ON "refunds" USING btree ("care_issue_id");
