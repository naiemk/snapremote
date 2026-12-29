CREATE TABLE "analytics_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"visitor_hash" text NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid,
	"source" text DEFAULT 'client' NOT NULL,
	"type" text NOT NULL,
	"name" text,
	"path" text NOT NULL,
	"country" char(2),
	"locale" text,
	"device" text NOT NULL,
	"referrer_host" text,
	"element" jsonb,
	"x_pct" real,
	"y_pct" real,
	"doc_h" integer,
	"vw" integer,
	"props" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "analytics_events_type_chk" CHECK ("analytics_events"."type" in ('pageview','click','event')),
	CONSTRAINT "analytics_events_device_chk" CHECK ("analytics_events"."device" in ('mobile','tablet','desktop')),
	CONSTRAINT "analytics_events_source_chk" CHECK ("analytics_events"."source" in ('client','server'))
);
--> statement-breakpoint
CREATE INDEX "analytics_events_created_idx" ON "analytics_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "analytics_events_path_type_created_idx" ON "analytics_events" USING btree ("path","type","created_at");--> statement-breakpoint
CREATE INDEX "analytics_events_session_idx" ON "analytics_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "analytics_events_visitor_created_idx" ON "analytics_events" USING btree ("visitor_hash","created_at");--> statement-breakpoint
CREATE INDEX "analytics_events_user_created_idx" ON "analytics_events" USING btree ("user_id","created_at");