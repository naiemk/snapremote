import {
  packageItems,
  packagePlanPrices,
  packagePlans,
  packageVersions,
  productVariants,
  productTranslations,
  settings,
} from "@snapremote/db";
import {
  DEFAULT_PACKAGE_MARGIN_FLOOR_BPS,
  PACKAGE_WEEK_DAYS,
  type Locale,
  type PackageMargin,
  type PackagePlan,
  type PublicPackage,
} from "@snapremote/schemas";
import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import { ApiError } from "../errors.js";
import { hiddenProductIds } from "../regions.js";
import { priceVariants, type PricedVariant } from "../orders/pricing.js";
import { num } from "../routes/payments.js";
import { projectMargin } from "./margin.js";

type Plan = typeof packagePlans.$inferSelect;
type Version = typeof packageVersions.$inferSelect;
type Item = typeof packageItems.$inferSelect;

export const FX_SETTING_KEY = "fx_irr_per_major";
export const MARGIN_FLOOR_SETTING_KEY = "package_margin_floor_bps";

const DAY_MS = 86_400_000;
export const addDays = (ymd: string, n: number): string => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);

const pick = (rec: Record<string, string> | undefined | null, locale: string): string => {
  const r = rec ?? {};
  return r[locale] ?? r["en"] ?? Object.values(r)[0] ?? "";
};

// ---- version resolution and expansion (shared with cart / checkout) -----------------------------------
/** The published version whose 7-day week covers `date`. */
export async function resolveVersion(db: DbExec, planId: string, date: string): Promise<Version | null> {
  const rows = await db
    .select()
    .from(packageVersions)
    .where(and(eq(packageVersions.planId, planId), eq(packageVersions.status, "published"), lte(packageVersions.weekStart, date), gte(packageVersions.weekStart, addDays(date, -(PACKAGE_WEEK_DAYS - 1)))))
    .orderBy(desc(packageVersions.weekStart))
    .limit(1);
  return rows[0] ?? null;
}

export interface ExpandedPackage {
  plan: Plan;
  version: Version;
  currency: string;
  priceMinor: number;
  retailMinor: number;
  discountMinor: number;
  lines: Array<{ item: Item; priced: PricedVariant; unitPriceMinor: number; lineTotalMinor: number }>;
}

/**
 * Prices a package for a delivery: every item at retail, the package price from the plan, and the difference as a discount.
 * Throws 409 with a specific code when the package cannot be fulfilled in that country on that date.
 */
export async function expandPackage(db: DbExec, planId: string, country: string, date: string): Promise<ExpandedPackage> {
  const [plan] = await db.select().from(packagePlans).where(eq(packagePlans.id, planId)).limit(1);
  if (!plan || plan.status !== "published" || plan.archivedAt) throw new ApiError(409, "package_unavailable", "This package is no longer available");
  const [price] = await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, planId), eq(packagePlanPrices.countryCode, country))).limit(1);
  if (!price) throw new ApiError(409, "package_unavailable", "This package is not available in the delivery country");
  const version = await resolveVersion(db, planId, date);
  if (!version) throw new ApiError(409, "package_unavailable", "This package has no menu for the delivery date");
  const items = await db.select().from(packageItems).where(eq(packageItems.versionId, version.id)).orderBy(asc(packageItems.id));
  const priced = await priceVariants(db, country, items.map((i) => i.variantId));
  const lines = items.map((item) => {
    const p = priced.get(item.variantId);
    if (!p) throw new ApiError(409, "package_unavailable", "An item in this package is not available for the delivery");
    if (p.currency !== price.currency) throw new ApiError(409, "currency_mismatch", "Package item currency does not match the package price");
    const unit = num(p.amountMinor);
    return { item, priced: p, unitPriceMinor: unit, lineTotalMinor: unit * item.qty };
  });
  const retail = lines.reduce((s, l) => s + l.lineTotalMinor, 0);
  const priceMinor = num(price.priceMinor);
  if (retail < priceMinor) throw new ApiError(409, "package_price_invalid", "The package price is above the value of its contents");
  return { plan, version, currency: price.currency, priceMinor, retailMinor: retail, discountMinor: retail - priceMinor, lines };
}

// ---- admin DTOs -----------------------------------------------------------------------------------------
async function variantInfo(db: DbExec, variantIds: string[]) {
  const out = new Map<string, { sku: string; name: Record<string, string> }>();
  if (!variantIds.length) return out;
  const vs = await db
    .select({ id: productVariants.id, sku: productVariants.sku, productId: productVariants.productId })
    .from(productVariants)
    .where(inArray(productVariants.id, variantIds));
  const trs = vs.length ? await db.select().from(productTranslations).where(inArray(productTranslations.productId, vs.map((v) => v.productId))) : [];
  for (const v of vs) {
    const name: Record<string, string> = {};
    for (const t of trs) if (t.productId === v.productId) name[t.locale] = t.name;
    out.set(v.id, { sku: v.sku, name });
  }
  return out;
}

const budgets = (v: Version) => (Array.isArray(v.categoryBudgets) ? (v.categoryBudgets as Array<{ categoryId: string; pct: number }>) : []);

export async function versionDtos(db: DbExec, versions: Version[]): Promise<PackagePlan["versions"]> {
  if (!versions.length) return [];
  const items = await db.select().from(packageItems).where(inArray(packageItems.versionId, versions.map((v) => v.id))).orderBy(asc(packageItems.id));
  const info = await variantInfo(db, [...new Set(items.map((i) => i.variantId))]);
  return versions.map((v) => ({
    id: v.id,
    planId: v.planId,
    weekStart: v.weekStart,
    status: v.status,
    notes: v.notes as Record<string, string>,
    categoryBudgets: budgets(v),
    publishedAt: v.publishedAt?.toISOString() ?? null,
    items: items
      .filter((i) => i.versionId === v.id)
      .map((i) => ({
        id: i.id,
        variantId: i.variantId,
        sku: info.get(i.variantId)?.sku ?? "",
        name: info.get(i.variantId)?.name ?? {},
        qty: i.qty,
        kind: i.kind as "core" | "flexible",
        categoryId: i.categoryId,
        unitCostIrr: i.unitCostIrr === null ? null : num(i.unitCostIrr),
      })),
  }));
}

export async function planDtos(db: DbExec, plans: Plan[]): Promise<PackagePlan[]> {
  if (!plans.length) return [];
  const ids = plans.map((p) => p.id);
  const prices = await db.select().from(packagePlanPrices).where(inArray(packagePlanPrices.planId, ids)).orderBy(asc(packagePlanPrices.countryCode));
  const versions = await db.select().from(packageVersions).where(inArray(packageVersions.planId, ids)).orderBy(desc(packageVersions.weekStart));
  const vdtos = await versionDtos(db, versions);
  return plans.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name as Record<string, string>,
    description: p.description as Record<string, string>,
    size: p.size as PackagePlan["size"],
    tier: p.tier as PackagePlan["tier"],
    cadence: p.cadence as PackagePlan["cadence"],
    status: p.status,
    prices: prices.filter((x) => x.planId === p.id).map((x) => ({ countryCode: x.countryCode as PackagePlan["prices"][number]["countryCode"], currency: x.currency, priceMinor: num(x.priceMinor) })),
    versions: vdtos.filter((v) => v.planId === p.id),
  }));
}

export async function planDto(db: DbExec, id: string): Promise<PackagePlan> {
  const [p] = await db.select().from(packagePlans).where(eq(packagePlans.id, id)).limit(1);
  if (!p) throw new ApiError(404, "not_found", "Package not found");
  return (await planDtos(db, [p]))[0]!;
}

export async function versionDto(db: DbExec, id: string) {
  const [v] = await db.select().from(packageVersions).where(eq(packageVersions.id, id)).limit(1);
  if (!v) throw new ApiError(404, "not_found", "Package version not found");
  return (await versionDtos(db, [v]))[0]!;
}

// ---- publish validation ----------------------------------------------------------------------------------
/** A version may publish only if, in every country the plan sells in, all items are buyable and the package price does not exceed their retail value. */
export async function assertVersionPublishable(db: DbExec, version: Version): Promise<void> {
  const prices = await db.select().from(packagePlanPrices).where(eq(packagePlanPrices.planId, version.planId));
  if (!prices.length) throw new ApiError(409, "package_no_prices", "Set a price for at least one country first");
  const items = await db.select().from(packageItems).where(eq(packageItems.versionId, version.id));
  if (!items.length) throw new ApiError(409, "package_empty", "A version needs at least one item");
  for (const pr of prices) {
    const priced = await priceVariants(db, pr.countryCode, items.map((i) => i.variantId));
    let retail = 0;
    for (const i of items) {
      const p = priced.get(i.variantId);
      if (!p) throw new ApiError(409, "package_item_unavailable", `An item is not available for sale in ${pr.countryCode}`);
      if (p.currency !== pr.currency) throw new ApiError(409, "currency_mismatch", `Item currency differs from the ${pr.countryCode} package price currency`);
      retail += num(p.amountMinor) * i.qty;
    }
    if (retail < num(pr.priceMinor)) throw new ApiError(409, "package_price_invalid", `The ${pr.countryCode} package price is above the value of its contents`);
  }
}

// ---- margin planner --------------------------------------------------------------------------------------
export async function packageMargin(db: DbExec, versionId: string, country: string): Promise<PackageMargin> {
  const [v] = await db.select().from(packageVersions).where(eq(packageVersions.id, versionId)).limit(1);
  if (!v) throw new ApiError(404, "not_found", "Package version not found");
  const [price] = await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, v.planId), eq(packagePlanPrices.countryCode, country))).limit(1);
  if (!price) throw new ApiError(404, "not_found", "The package has no price for that country");
  const items = await db.select().from(packageItems).where(eq(packageItems.versionId, v.id));
  const costIrr = items.every((i) => i.unitCostIrr !== null) && items.length ? items.reduce((s, i) => s + BigInt(i.qty) * i.unitCostIrr!, 0n) : null;
  const [fxRow] = await db.select().from(settings).where(eq(settings.key, FX_SETTING_KEY)).limit(1);
  const fxRaw = (fxRow?.value as Record<string, number> | undefined)?.[price.currency];
  const fx = typeof fxRaw === "number" && Number.isInteger(fxRaw) && fxRaw > 0 ? BigInt(fxRaw) : null;
  const [floorRow] = await db.select().from(settings).where(eq(settings.key, MARGIN_FLOOR_SETTING_KEY)).limit(1);
  const floorBps = typeof floorRow?.value === "number" ? (floorRow.value as number) : DEFAULT_PACKAGE_MARGIN_FLOOR_BPS;
  const m = projectMargin({ priceMinor: price.priceMinor, currency: price.currency, costIrr, fxIrrPerMajor: fx, floorBps });
  const priced = await priceVariants(db, country, items.map((i) => i.variantId));
  const retail = items.every((i) => priced.has(i.variantId)) ? items.reduce((s, i) => s + num(priced.get(i.variantId)!.amountMinor) * i.qty, 0) : null;
  return {
    versionId,
    countryCode: country as PackageMargin["countryCode"],
    currency: price.currency,
    priceMinor: num(price.priceMinor),
    costIrr: costIrr === null ? null : num(costIrr),
    fxIrrPerMajor: fx === null ? null : num(fx),
    costMinor: m.costMinor === null ? null : num(m.costMinor),
    marginMinor: m.marginMinor === null ? null : num(m.marginMinor),
    marginBps: m.marginBps,
    floorBps,
    belowFloor: m.belowFloor,
    retailMinor: retail,
  };
}

// ---- public browse ---------------------------------------------------------------------------------------
/** The version a shopper sees: the one covering `date`, else the next published week. */
async function visibleVersion(db: DbExec, planId: string, date: string): Promise<Version | null> {
  return (
    (await resolveVersion(db, planId, date)) ??
    (await db.select().from(packageVersions).where(and(eq(packageVersions.planId, planId), eq(packageVersions.status, "published"), gte(packageVersions.weekStart, date))).orderBy(asc(packageVersions.weekStart)).limit(1))[0] ??
    null
  );
}

async function publicPackage(db: DbExec, plan: Plan, price: typeof packagePlanPrices.$inferSelect, country: string, locale: Locale, date: string, hidden: Set<string> = new Set()): Promise<PublicPackage | null> {
  const version = await visibleVersion(db, plan.id, date);
  if (!version) return null;
  const items = await db.select().from(packageItems).where(eq(packageItems.versionId, version.id)).orderBy(asc(packageItems.id));
  const priced = await priceVariants(db, country, items.map((i) => i.variantId));
  if (!items.length || items.some((i) => !priced.has(i.variantId))) return null;
  if (items.some((i) => hidden.has(priced.get(i.variantId)!.productId))) return null;
  const pubItems = items.map((i) => {
    const p = priced.get(i.variantId)!;
    return { variantId: i.variantId, name: pick(p.name, locale), unit: p.unit, qty: i.qty, kind: i.kind as "core" | "flexible", unitPriceMinor: num(p.amountMinor) };
  });
  const retail = pubItems.reduce((s, i) => s + i.unitPriceMinor * i.qty, 0);
  const priceMinor = num(price.priceMinor);
  if (retail < priceMinor) return null;
  const others = await db
    .select()
    .from(packageVersions)
    .where(and(eq(packageVersions.planId, plan.id), eq(packageVersions.status, "published"), gte(packageVersions.weekStart, date)))
    .orderBy(asc(packageVersions.weekStart))
    .limit(8);
  return {
    id: plan.id,
    slug: plan.slug,
    name: pick(plan.name as Record<string, string>, locale),
    description: pick(plan.description as Record<string, string>, locale) || null,
    locale,
    size: plan.size as PublicPackage["size"],
    tier: plan.tier as PublicPackage["tier"],
    cadence: plan.cadence as PublicPackage["cadence"],
    price: { amountMinor: priceMinor, currency: price.currency },
    contents: {
      versionId: version.id,
      weekStart: version.weekStart,
      whatChanges: pick(version.notes as Record<string, string>, locale),
      retailMinor: retail,
      savingMinor: retail - priceMinor,
      items: pubItems,
    },
    upcomingWeeks: others.filter((o) => o.id !== version.id).map((o) => ({ weekStart: o.weekStart, whatChanges: pick(o.notes as Record<string, string>, locale) })),
  };
}

export async function listPublicPackages(db: DbExec, country: string, locale: Locale, region?: string): Promise<PublicPackage[]> {
  const hidden = new Set(await hiddenProductIds(db, region));
  const plans = await db.select().from(packagePlans).where(and(eq(packagePlans.status, "published"), isNull(packagePlans.archivedAt))).orderBy(asc(packagePlans.size), asc(packagePlans.tier), asc(packagePlans.slug));
  const today = todayUtc();
  const out: PublicPackage[] = [];
  for (const plan of plans) {
    const [price] = await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, plan.id), eq(packagePlanPrices.countryCode, country))).limit(1);
    if (!price) continue;
    const dto = await publicPackage(db, plan, price, country, locale, today, hidden);
    if (dto) out.push(dto);
  }
  return out;
}

export async function getPublicPackage(db: DbExec, slug: string, country: string, locale: Locale, date?: string, region?: string): Promise<PublicPackage> {
  const [plan] = await db.select().from(packagePlans).where(and(eq(packagePlans.slug, slug), eq(packagePlans.status, "published"), isNull(packagePlans.archivedAt))).limit(1);
  const [price] = plan ? await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, plan.id), eq(packagePlanPrices.countryCode, country))).limit(1) : [];
  const dto = plan && price ? await publicPackage(db, plan, price, country, locale, date ?? todayUtc(), new Set(await hiddenProductIds(db, region))) : null;
  if (!dto) throw new ApiError(404, "not_found", "Package not found");
  return dto;
}

