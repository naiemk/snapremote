-- Every country is charged in EUR (no FX): open baskets, package prices and delivery pricing move to EUR. Same minor numbers.
-- Orders, payments, ledger and wallets are never touched (USD history stays USD); no price list is published here (a human step).
UPDATE "carts" SET "currency" = 'EUR', "version" = "version" + 1 WHERE "status" = 'open' AND "currency" <> 'EUR';
--> statement-breakpoint
UPDATE "package_plan_prices" SET "currency" = 'EUR', "updated_at" = now() WHERE "currency" <> 'EUR';
--> statement-breakpoint
-- Per-country delivery pricing in EUR: keep an existing entry's amounts (it was USD or unset), else the old default 9.00 / free from 60.00.
INSERT INTO "settings" ("key", "value")
SELECT 'delivery_pricing', jsonb_object_agg(c, jsonb_build_object(
  'feeMinor', coalesce((cur.value -> c ->> 'feeMinor')::int, 900),
  'freeAboveMinor', CASE WHEN cur.value -> c ? 'freeAboveMinor' THEN cur.value -> c -> 'freeAboveMinor' ELSE '6000'::jsonb END,
  'currency', 'EUR'))
FROM unnest(ARRAY['SE', 'CA', 'US', 'AE', 'TR']) AS c
LEFT JOIN (SELECT value FROM "settings" WHERE "key" = 'delivery_pricing') cur ON true
ON CONFLICT ("key") DO UPDATE SET "value" = "settings"."value" || excluded."value", "updated_at" = now();
