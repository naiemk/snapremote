CREATE TABLE "wallet_promo_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"amount_minor" bigint NOT NULL,
	"remaining_minor" bigint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"expired" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_lots_chk" CHECK ("wallet_promo_lots"."amount_minor" > 0 and "wallet_promo_lots"."remaining_minor" >= 0 and "wallet_promo_lots"."remaining_minor" <= "wallet_promo_lots"."amount_minor")
);
--> statement-breakpoint
CREATE TABLE "wallet_topups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"amount_minor" bigint NOT NULL,
	"rail" "payment_rail" NOT NULL,
	"state" text DEFAULT 'created' NOT NULL,
	"provider_id" text,
	"provider_payment_id" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_topups_currency_fmt_chk" CHECK ("wallet_topups"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "wallet_topups_amount_chk" CHECK ("wallet_topups"."amount_minor" > 0),
	CONSTRAINT "wallet_topups_state_chk" CHECK ("wallet_topups"."state" in ('created','credited','failed'))
);
--> statement-breakpoint
CREATE TABLE "wallet_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"wallet_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" bigint NOT NULL,
	"promo_part_minor" bigint DEFAULT 0 NOT NULL,
	"balance_after_minor" bigint NOT NULL,
	"promo_lots" jsonb,
	"order_id" uuid,
	"care_issue_id" uuid,
	"proposal_id" uuid,
	"topup_id" uuid,
	"refund_id" uuid,
	"created_by" uuid,
	"reason" text,
	"posting_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_tx_kind_chk" CHECK ("wallet_transactions"."kind" in ('topup','spend','refund','credit','promo_credit','promo_expiry')),
	CONSTRAINT "wallet_tx_amount_chk" CHECK ("wallet_transactions"."amount_minor" <> 0)
);
--> statement-breakpoint
CREATE TABLE "wallets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"currency" char(3) NOT NULL,
	"balance_minor" bigint DEFAULT 0 NOT NULL,
	"promo_minor" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallets_currency_fmt_chk" CHECK ("wallets"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "wallets_balance_chk" CHECK ("wallets"."balance_minor" >= 0),
	CONSTRAINT "wallets_promo_chk" CHECK ("wallets"."promo_minor" >= 0 and "wallets"."promo_minor" <= "wallets"."balance_minor")
);
--> statement-breakpoint
ALTER TABLE "proposals" DROP CONSTRAINT "proposals_kind_chk";--> statement-breakpoint
ALTER TABLE "wallet_promo_lots" ADD CONSTRAINT "wallet_promo_lots_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_topups" ADD CONSTRAINT "wallet_topups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_wallet_id_wallets_id_fk" FOREIGN KEY ("wallet_id") REFERENCES "public"."wallets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transactions" ADD CONSTRAINT "wallet_transactions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wallet_lots_due_idx" ON "wallet_promo_lots" USING btree ("expires_at") WHERE not "wallet_promo_lots"."expired";--> statement-breakpoint
CREATE INDEX "wallet_lots_wallet_idx" ON "wallet_promo_lots" USING btree ("wallet_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_topups_idem_uq" ON "wallet_topups" USING btree ("user_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_topups_provider_uq" ON "wallet_topups" USING btree ("rail","provider_id") WHERE "wallet_topups"."provider_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_topups_pay_uq" ON "wallet_topups" USING btree ("rail","provider_payment_id") WHERE "wallet_topups"."provider_payment_id" is not null;--> statement-breakpoint
CREATE INDEX "wallet_topups_user_idx" ON "wallet_topups" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_tx_posting_uq" ON "wallet_transactions" USING btree ("posting_key");--> statement-breakpoint
CREATE UNIQUE INDEX "wallet_tx_proposal_uq" ON "wallet_transactions" USING btree ("proposal_id") WHERE "wallet_transactions"."proposal_id" is not null;--> statement-breakpoint
CREATE INDEX "wallet_tx_wallet_idx" ON "wallet_transactions" USING btree ("wallet_id","created_at");--> statement-breakpoint
CREATE INDEX "wallet_tx_order_idx" ON "wallet_transactions" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wallets_user_currency_uq" ON "wallets" USING btree ("user_id","currency");--> statement-breakpoint
ALTER TABLE "proposals" ADD CONSTRAINT "proposals_kind_chk" CHECK ("proposals"."kind" in ('refund','credit'));--> statement-breakpoint
CREATE TRIGGER wallet_transactions_no_update_delete BEFORE UPDATE OR DELETE ON "wallet_transactions"
  FOR EACH ROW EXECUTE FUNCTION ledger_append_only();
--> statement-breakpoint
CREATE TRIGGER wallet_transactions_no_truncate BEFORE TRUNCATE ON "wallet_transactions"
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();
