import { addresses, deliveryWindows, prices, serviceAreas, productCountries, productTranslations, productVariants, products, recipients, settings } from "@snapremote/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ADDRESS_FORMS, type DeliveryCountry } from "@snapremote/schemas";
import { ApiError } from "../errors.js";
import { pricingLists } from "../routes/catalog.js";
import { assertEnabled, serviceCheck } from "../routes/recipients.js";

// ---- delivery fee and free-delivery threshold -----------------------------------------------------------
export interface DeliveryPricing {
  feeMinor: number;
  /** A delivery whose items total at least this ships free. Null = never free. */
  freeAboveMinor: number | null;
}
export const DEFAULT_DELIVERY_PRICING: DeliveryPricing = { feeMinor: 900, freeAboveMinor: 6000 };
export const DELIVERY_PRICING_KEY = "delivery_pricing";
type PricingMap = Record<string, DeliveryPricing>;

export async function loadPricingMap(db: DbExec, opts: { lock?: boolean } = {}): Promise<PricingMap> {
  const q = db.select().from(settings).where(eq(settings.key, DELIVERY_PRICING_KEY)).limit(1);
  const [row] = await (opts.lock ? q.for("update") : q);
  return (row?.value ?? {}) as PricingMap;
}

export const pricingFor = (map: PricingMap, country: string): { pricing: DeliveryPricing; isDefault: boolean } => {
  const own = map[country];
  if (own) return { pricing: own, isDefault: false };
  return { pricing: map.default ?? DEFAULT_DELIVERY_PRICING, isDefault: true };
};

/** Integer cents only. The boundary is inclusive: exactly the threshold is free. */
export function deliveryFee(subtotalMinor: number, p: DeliveryPricing): { feeMinor: number; free: boolean; amountToFreeMinor: number | null } {
  if (p.freeAboveMinor === null) return { feeMinor: p.feeMinor, free: false, amountToFreeMinor: null };
  if (subtotalMinor >= p.freeAboveMinor) return { feeMinor: 0, free: true, amountToFreeMinor: 0 };
  return { feeMinor: p.feeMinor, free: false, amountToFreeMinor: p.freeAboveMinor - subtotalMinor };
}

// ---- purchasable variants and their prices ----------------------------------------------------------------
export interface PricedVariant {
  variantId: string;
  sku: string;
  productId: string;
  name: Record<string, string>;
  unit: string;
  amountMinor: bigint;
  currency: string;
  priceListId: string;
  priceListVersion: number;
}

/** Variants that can be bought in a country right now (published, available, active, approved name, priced). */
export async function priceVariants(db: DbExec, country: string, variantIds: string[]): Promise<Map<string, PricedVariant>> {
  const out = new Map<string, PricedVariant>();
  if (!variantIds.length) return out;
  const vs = await db
    .select({ v: productVariants, p: products })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .where(
      and(
        inArray(productVariants.id, variantIds),
        eq(productVariants.active, true),
        isNull(productVariants.archivedAt),
        eq(products.status, "published"),
        isNull(products.archivedAt),
        sql`exists (select 1 from ${productCountries} pc where pc.product_id = ${products.id} and pc.country_code = ${country} and pc.available)`,
      ),
    );
  if (!vs.length) return out;
  const trs = await db
    .select()
    .from(productTranslations)
    .where(and(inArray(productTranslations.productId, vs.map((x) => x.p.id)), eq(productTranslations.approved, true)));
  const lists = await pricingLists(db, country);
  const rows = lists.length ? await db.select().from(prices).where(and(inArray(prices.variantId, vs.map((x) => x.v.id)), inArray(prices.priceListId, lists.map((l) => l.id)))) : [];
  for (const { v, p } of vs) {
    const name: Record<string, string> = {};
    for (const t of trs) if (t.productId === p.id) name[t.locale] = t.name;
    if (!Object.keys(name).length) continue;
    for (const l of lists) {
      const pr = rows.find((r) => r.variantId === v.id && r.priceListId === l.id);
      if (!pr) continue;
      out.set(v.id, { variantId: v.id, sku: v.sku, productId: p.id, name, unit: p.unit, amountMinor: pr.amountMinor, currency: pr.currency, priceListId: l.id, priceListVersion: l.version });
      break;
    }
  }
  return out;
}

// ---- delivery target (recipient, address, day, window) -----------------------------------------------------
export interface DeliveryTarget {
  recipient: typeof recipients.$inferSelect;
  address: typeof addresses.$inferSelect;
  countryCode: string;
  serviceAreaId: string;
  windowId: string | null;
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Local calendar date and "HH:MM" in a timezone. */
export function localNow(timezone: string, now = new Date()): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` };
}

/**
 * Everything that must hold for one cart delivery, re-checked at quote and order time:
 * owned recipient and address, country enabled (the IR kill switch), address in an active service area,
 * a delivery day of that area respecting lead time and cutoff, and a window of that area.
 */
export async function validateDeliveryTarget(
  db: DbExec,
  uid: string,
  t: { recipientId: string | null; addressId: string | null; deliveryDate: string | null; windowId: string | null },
  now = new Date(),
): Promise<DeliveryTarget & { deliveryDate: string }> {
  if (!t.recipientId || !t.addressId || !t.deliveryDate) throw new ApiError(409, "cart_incomplete", "Choose a recipient, an address and a delivery date for every delivery");
  const [recipient] = await db.select().from(recipients).where(and(eq(recipients.id, t.recipientId), eq(recipients.userId, uid), isNull(recipients.archivedAt))).limit(1);
  if (!recipient) throw new ApiError(404, "not_found", "Recipient not found");
  const [address] = await db.select().from(addresses).where(and(eq(addresses.id, t.addressId), eq(addresses.recipientId, recipient.id), isNull(addresses.archivedAt))).limit(1);
  if (!address) throw new ApiError(404, "not_found", "Address not found");
  await assertEnabled(db, address.countryCode);
  // Countries that need a pin (IR) must have one before anything is quoted or ordered; the UI sends the buyer to the address.
  if (ADDRESS_FORMS[address.countryCode as DeliveryCountry]?.pin === "required" && (address.lat === null || address.lng === null)) throw new ApiError(409, "pin_required", "This address needs a map pin before delivery");
  const sc = await serviceCheck(db, address.countryCode, address.lat === null ? null : Number(address.lat), address.lng === null ? null : Number(address.lng));
  if (!sc.served || !sc.area) throw new ApiError(409, "outside_service_area", "We do not deliver to this address yet");

  const [y, m, d] = t.deliveryDate.split("-").map(Number);
  const target = new Date(Date.UTC(y!, m! - 1, d!));
  if (Number.isNaN(target.getTime()) || ymd(target) !== t.deliveryDate) throw new ApiError(400, "validation_error", "deliveryDate must be a valid date");
  const day = sc.deliveryDays.find((x) => x.weekday === target.getUTCDay());
  if (!day) throw new ApiError(409, "invalid_delivery_date", "We do not deliver to this area on that day");
  const [area] = await db.select().from(serviceAreas).where(eq(serviceAreas.id, sc.area.id)).limit(1);
  const local = localNow(area!.timezone, now);
  const [ly, lm, ld] = local.date.split("-").map(Number);
  const earliest = new Date(Date.UTC(ly!, lm! - 1, ld!) + (day.leadDays + (local.time >= day.cutoffTime ? 1 : 0)) * 86400000);
  if (t.deliveryDate < ymd(earliest)) throw new ApiError(409, "invalid_delivery_date", `The earliest delivery date for this area is ${ymd(earliest)}`);

  const wins = await db.select().from(deliveryWindows).where(and(eq(deliveryWindows.serviceAreaId, sc.area.id), eq(deliveryWindows.active, true)));
  let windowId: string | null = null;
  if (t.windowId) {
    if (!wins.some((w) => w.id === t.windowId)) throw new ApiError(409, "invalid_window", "That delivery window is not available for this area");
    windowId = t.windowId;
  } else if (wins.length) throw new ApiError(409, "window_required", "Choose a delivery window");
  return { recipient, address, countryCode: address.countryCode, serviceAreaId: sc.area.id, windowId, deliveryDate: t.deliveryDate };
}
