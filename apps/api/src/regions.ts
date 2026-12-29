import { settings } from "@snapremote/db";
import { REGIONS, type Region, type RegionRules } from "@snapremote/schemas";
import { eq, sql } from "drizzle-orm";
import type { DbExec } from "./audit.js";
import { ApiError } from "./errors.js";

export const REGION_RULES_KEY = "region_rules";

const empty = (): RegionRules => ({ NA: { hiddenProductIds: [] }, EU: { hiddenProductIds: [] }, AE: { hiddenProductIds: [] }, TR: { hiddenProductIds: [] }, SE: { hiddenProductIds: [] } });

/** Stored rules merged over the defaults (no rules = nothing differs between regions). Tolerates malformed stored JSON. */
export function normalizeRules(raw: unknown): RegionRules {
  const out = empty();
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  for (const r of REGIONS) {
    const ids = (obj[r] as { hiddenProductIds?: unknown } | undefined)?.hiddenProductIds;
    if (Array.isArray(ids)) out[r] = { hiddenProductIds: [...new Set(ids.filter((x): x is string => typeof x === "string"))] };
  }
  return out;
}

export async function loadRegionRules(db: DbExec): Promise<RegionRules> {
  const [row] = await db.select().from(settings).where(eq(settings.key, REGION_RULES_KEY)).limit(1);
  return normalizeRules(row?.value);
}

/** Product ids hidden for a region ([] when the region is unknown or has no rules). */
export async function hiddenProductIds(db: DbExec, region: Region | string | null | undefined): Promise<string[]> {
  if (!region || !(REGIONS as readonly string[]).includes(region)) return [];
  return (await loadRegionRules(db))[region as Region].hiddenProductIds;
}

/** Checkout/cart guard: a product hidden for the basket's region cannot be bought. */
export async function assertNotHidden(db: DbExec, region: string | null | undefined, productIds: string[]): Promise<void> {
  if (!region || !productIds.length) return;
  const hidden = new Set(await hiddenProductIds(db, region));
  if (productIds.some((p) => hidden.has(p))) throw new ApiError(409, "item_unavailable", "An item in your cart is not available in your region");
}

export async function saveRegionRules(db: DbExec, patch: Partial<RegionRules>): Promise<RegionRules> {
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${REGION_RULES_KEY}))`);
  const next = normalizeRules({ ...(await loadRegionRules(db)), ...patch });
  await db.insert(settings).values({ key: REGION_RULES_KEY, value: next }).onConflictDoUpdate({ target: settings.key, set: { value: next, updatedAt: new Date() } });
  return next;
}
