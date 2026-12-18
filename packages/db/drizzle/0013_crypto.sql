CREATE TABLE "crypto_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" text NOT NULL,
	"intent_id" uuid,
	"topup_id" uuid,
	"user_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"asset" text NOT NULL,
	"network" text NOT NULL,
	"address" text NOT NULL,
	"hosted_url" text NOT NULL,
	"asset_amount" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"received_minor" bigint DEFAULT 0 NOT NULL,
	"credited_minor" bigint DEFAULT 0 NOT NULL,
	"anomaly" text,
	"anomaly_minor" bigint,
	"last_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crypto_invoices_currency_fmt_chk" CHECK ("crypto_invoices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "crypto_invoices_state_chk" CHECK ("crypto_invoices"."state" in ('open','paid','underpaid','overpaid','expired')),
	CONSTRAINT "crypto_invoices_link_chk" CHECK (("crypto_invoices"."intent_id" is not null) <> ("crypto_invoices"."topup_id" is not null)),
	CONSTRAINT "crypto_invoices_amount_chk" CHECK ("crypto_invoices"."amount_minor" > 0 and "crypto_invoices"."received_minor" >= 0 and "crypto_invoices"."credited_minor" >= 0)
);
--> statement-breakpoint
ALTER TABLE "crypto_invoices" ADD CONSTRAINT "crypto_invoices_intent_id_payment_intents_id_fk" FOREIGN KEY ("intent_id") REFERENCES "public"."payment_intents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_invoices" ADD CONSTRAINT "crypto_invoices_topup_id_wallet_topups_id_fk" FOREIGN KEY ("topup_id") REFERENCES "public"."wallet_topups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_invoices" ADD CONSTRAINT "crypto_invoices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crypto_invoices_provider_uq" ON "crypto_invoices" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "crypto_invoices_open_idx" ON "crypto_invoices" USING btree ("state","expires_at");--> statement-breakpoint
INSERT INTO "ledger_accounts" ("code", "name", "type") VALUES
  ('1007', 'Crypto clearing - stablecoin invoices', 'asset')
ON CONFLICT ("code") DO NOTHING;
