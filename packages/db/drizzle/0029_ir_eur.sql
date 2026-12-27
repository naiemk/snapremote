-- Iran orders are charged in EUR (no FX): open Iran baskets, Iran package prices and Iran delivery pricing move to EUR.
-- Same minor numbers; no price list is published here (publishing is a human step).
UPDATE "carts" SET "currency" = 'EUR' WHERE "status" = 'open' AND "country_code" = 'IR';
--> statement-breakpoint
UPDATE "package_plan_prices" SET "currency" = 'EUR', "updated_at" = now() WHERE "country_code" = 'IR' AND "currency" <> 'EUR';
--> statement-breakpoint
INSERT INTO "settings" ("key", "value") VALUES ('delivery_pricing', jsonb_build_object('IR', jsonb_build_object('feeMinor', 900, 'freeAboveMinor', 6000, 'currency', 'EUR')))
ON CONFLICT ("key") DO UPDATE SET "value" = "settings"."value" || excluded."value", "updated_at" = now();
