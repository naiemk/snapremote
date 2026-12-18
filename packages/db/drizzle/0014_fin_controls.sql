CREATE TABLE "closed_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_end" date NOT NULL,
	"note" text,
	"closed_by" uuid NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "manual_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"currency" char(3) NOT NULL,
	"memo" text NOT NULL,
	"lines" jsonb NOT NULL,
	"total_minor" bigint NOT NULL,
	"proposed_by" uuid NOT NULL,
	"proposed_by_user" uuid NOT NULL,
	"approved_by" uuid,
	"rejected_by" uuid,
	"entry_id" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "manual_entries_currency_fmt_chk" CHECK ("manual_entries"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "manual_entries_state_chk" CHECK ("manual_entries"."state" in ('pending','posted','rejected')),
	CONSTRAINT "manual_entries_total_chk" CHECK ("manual_entries"."total_minor" > 0),
	CONSTRAINT "manual_entries_two_person_chk" CHECK ("manual_entries"."approved_by" is null or "manual_entries"."approved_by" <> "manual_entries"."proposed_by_user")
);
--> statement-breakpoint
CREATE TABLE "reconciliation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text NOT NULL,
	"trigger" text DEFAULT 'manual' NOT NULL,
	"checks" jsonb NOT NULL,
	"mismatches" integer DEFAULT 0 NOT NULL,
	"started_by" uuid,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliation_runs_status_chk" CHECK ("reconciliation_runs"."status" in ('ok','mismatch'))
);
--> statement-breakpoint
ALTER TABLE "manual_entries" ADD CONSTRAINT "manual_entries_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "closed_periods_end_uq" ON "closed_periods" USING btree ("period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "closed_periods_idem_uq" ON "closed_periods" USING btree ("idempotency_key") WHERE "closed_periods"."idempotency_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "manual_entries_idem_uq" ON "manual_entries" USING btree ("idempotency_key") WHERE "manual_entries"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "manual_entries_owner_idx" ON "manual_entries" USING btree ("proposed_by_user","created_at");--> statement-breakpoint
CREATE INDEX "manual_entries_state_idx" ON "manual_entries" USING btree ("state","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reconciliation_runs_idem_uq" ON "reconciliation_runs" USING btree ("idempotency_key") WHERE "reconciliation_runs"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "reconciliation_runs_created_idx" ON "reconciliation_runs" USING btree ("created_at");--> statement-breakpoint
CREATE FUNCTION closed_periods_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'closed periods cannot be changed or deleted' USING ERRCODE = '23001';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER closed_periods_no_change BEFORE UPDATE OR DELETE ON "closed_periods"
  FOR EACH ROW EXECUTE FUNCTION closed_periods_immutable();
--> statement-breakpoint
CREATE TRIGGER closed_periods_no_truncate BEFORE TRUNCATE ON "closed_periods"
  FOR EACH STATEMENT EXECUTE FUNCTION closed_periods_immutable();
--> statement-breakpoint
CREATE FUNCTION journal_entry_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked date;
BEGIN
  -- a period close holds the exclusive form of this lock until it commits, so an insert can never slip past a concurrent close
  PERFORM pg_advisory_xact_lock_shared(hashtext('close-period'));
  SELECT max(period_end) INTO locked FROM closed_periods;
  IF locked IS NOT NULL AND (NEW.posted_at AT TIME ZONE 'UTC')::date <= locked THEN
    RAISE EXCEPTION 'journal entry dated % falls in a closed period (closed through %)', (NEW.posted_at AT TIME ZONE 'UTC')::date, locked
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_period_open BEFORE INSERT ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION journal_entry_period_open();
