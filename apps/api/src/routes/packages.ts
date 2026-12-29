import {
  addCartPackageRoute,
  createPackageRoute,
  createPackageVersionRoute,
  getPackageAdminRoute,
  listPackagesAdminRoute,
  packageMarginRoute,
  publicGetPackageRoute,
  publicListPackagesRoute,
  publishPackageRoute,
  publishPackageVersionRoute,
  removeCartPackageRoute,
  unpublishPackageRoute,
  unpublishPackageVersionRoute,
  updatePackageRoute,
  updatePackageVersionRoute,
} from "@snapremote/schemas";
import { lockCart, setRegion } from "./cart.js";
import { assertNotHidden } from "../regions.js";
import { addresses, cartDeliveries, carts, packageItems, packagePlanPrices, packagePlans, packageVersions, productVariants } from "@snapremote/db";
import { and, desc, eq, gte } from "drizzle-orm";
import type { DbExec } from "../audit.js";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { bumpCart, cartDto } from "../orders/service.js";
import { assertVersionPublishable, getPublicPackage, listPublicPackages, packageMargin, planDto, planDtos, resolveVersion, versionDto } from "../packages/service.js";
import { implement, type RouteImpl } from "../registry.js";

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}
async function guarded<T>(fn: () => Promise<T>, what: string): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const c = pgCode(err);
    if (c === "23505") throw new ApiError(409, "conflict", `${what} already exists`);
    if (c === "23503") throw new ApiError(400, "invalid_reference", `${what}: a referenced record does not exist`);
    throw err;
  }
}

type PriceIn = { countryCode: string; currency: string; priceMinor: number };
async function replacePrices(db: DbExec, planId: string, prices: PriceIn[]) {
  if (new Set(prices.map((p) => p.countryCode)).size !== prices.length) throw new ApiError(400, "duplicate_country", "One price per country");
  await db.delete(packagePlanPrices).where(eq(packagePlanPrices.planId, planId));
  if (prices.length) await guarded(() => db.insert(packagePlanPrices).values(prices.map((p) => ({ planId, countryCode: p.countryCode, currency: p.currency, priceMinor: BigInt(p.priceMinor) }))), "Package price");
}

type ItemIn = { variantId: string; qty: number; kind: "core" | "flexible"; categoryId?: string | null; unitCostIrr?: number | null };
async function replaceItems(db: DbExec, versionId: string, items: ItemIn[]) {
  if (new Set(items.map((i) => i.variantId)).size !== items.length) throw new ApiError(400, "duplicate_item", "Each product variant may appear once");
  await db.delete(packageItems).where(eq(packageItems.versionId, versionId));
  await guarded(
    () => db.insert(packageItems).values(items.map((i) => ({ versionId, variantId: i.variantId, qty: i.qty, kind: i.kind, categoryId: i.categoryId ?? null, unitCostIrr: i.unitCostIrr == null ? null : BigInt(i.unitCostIrr) }))),
    "Package item",
  );
}

async function loadVersion(db: DbExec, id: string) {
  const [v] = await db.select().from(packageVersions).where(eq(packageVersions.id, id)).limit(1);
  if (!v) throw new ApiError(404, "not_found", "Package version not found");
  return v;
}

function buyerId(p: Principal | null): string {
  if (!p || p.type !== "user") throw new ApiError(403, "forbidden", "Only buyer accounts have a cart");
  return p.id;
}

/** Finds the delivery, locks its basket (always the first lock, see lockCart), then re-reads it. */
async function ownOpenDelivery(db: DbExec, uid: string, id: string) {
  const first = await findOpenDelivery(db, uid, id);
  await lockCart(db, first.cart.id);
  return findOpenDelivery(db, uid, id);
}

async function findOpenDelivery(db: DbExec, uid: string, id: string) {
  const [row] = await db
    .select({ d: cartDeliveries, cart: carts })
    .from(cartDeliveries)
    .innerJoin(carts, eq(carts.id, cartDeliveries.cartId))
    .where(and(eq(cartDeliveries.id, id), eq(carts.userId, uid), eq(carts.status, "open")))
    .limit(1);
  if (!row) throw new ApiError(404, "not_found", "Delivery not found in your cart");
  return row;
}

const cartAudit = { entityType: "cart", entityId: (_i: unknown, o: { id: string | null }) => o.id } as const;

export const packageRoutes: RouteImpl[] = [
  // ---- admin
  implement(listPackagesAdminRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const rows = await db.select().from(packagePlans).where(input.status ? eq(packagePlans.status, input.status) : undefined).orderBy(desc(packagePlans.createdAt));
      return { packages: await planDtos(db, rows) };
    },
  }),
  implement(getPackageAdminRoute, { tags: ["packages"], handler: async ({ db, input }) => planDto(db, input.id) }),
  implement(createPackageRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const [p] = await guarded(() => db.insert(packagePlans).values({ slug: input.slug, name: input.name, description: input.description ?? {}, size: input.size, tier: input.tier, cadence: input.cadence }).returning(), "Package slug");
      await replacePrices(db, p!.id, input.prices);
      return planDto(db, p!.id);
    },
    audit: { action: "package.create", entityType: "package_plan", entityId: (_i, o) => o.id, after: (o) => ({ slug: o.slug, prices: o.prices }) },
  }),
  implement(updatePackageRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const [p] = await db.select().from(packagePlans).where(eq(packagePlans.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Package not found");
      const set: Partial<typeof packagePlans.$inferInsert> = { updatedAt: new Date() };
      if (input.name !== undefined) set.name = input.name;
      if (input.description !== undefined) set.description = input.description;
      await db.update(packagePlans).set(set).where(eq(packagePlans.id, input.id));
      if (input.prices !== undefined) {
        if (p.status === "published" && !input.prices.length) throw new ApiError(409, "package_no_prices", "A published package needs a price; unpublish it first");
        await replacePrices(db, input.id, input.prices);
        // A price change must not leave a published week with a price above its contents.
        if (p.status === "published") {
          // Only current and future weeks: past published weeks were sold already.
          const cutoff = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
          for (const v of await db.select().from(packageVersions).where(and(eq(packageVersions.planId, input.id), eq(packageVersions.status, "published"), gte(packageVersions.weekStart, cutoff)))) await assertVersionPublishable(db, v);
        }
      }
      return planDto(db, input.id);
    },
    audit: { action: "package.update", entityType: "package_plan", entityId: (i) => i.id, after: (o) => ({ name: o.name, prices: o.prices }) },
  }),
  implement(publishPackageRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const [p] = await db.select().from(packagePlans).where(eq(packagePlans.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Package not found");
      const prices = await db.select().from(packagePlanPrices).where(eq(packagePlanPrices.planId, input.id));
      if (!prices.length) throw new ApiError(409, "package_no_prices", "Set a price for at least one country first");
      await db.update(packagePlans).set({ status: "published", updatedAt: new Date() }).where(eq(packagePlans.id, input.id));
      return planDto(db, input.id);
    },
    audit: { action: "package.publish", entityType: "package_plan", entityId: (i) => i.id },
  }),
  implement(unpublishPackageRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const r = await db.update(packagePlans).set({ status: "draft", updatedAt: new Date() }).where(eq(packagePlans.id, input.id)).returning({ id: packagePlans.id });
      if (!r.length) throw new ApiError(404, "not_found", "Package not found");
      return planDto(db, input.id);
    },
    audit: { action: "package.unpublish", entityType: "package_plan", entityId: (i) => i.id },
  }),
  implement(createPackageVersionRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const [p] = await db.select({ id: packagePlans.id }).from(packagePlans).where(eq(packagePlans.id, input.id)).limit(1);
      if (!p) throw new ApiError(404, "not_found", "Package not found");
      const [v] = await guarded(() => db.insert(packageVersions).values({ planId: input.id, weekStart: input.weekStart, notes: input.notes ?? {}, categoryBudgets: input.categoryBudgets ?? [] }).returning(), "A version for that week");
      await replaceItems(db, v!.id, input.items);
      return versionDto(db, v!.id);
    },
    audit: { action: "package_version.create", entityType: "package_version", entityId: (_i, o) => o.id, after: (o) => ({ planId: o.planId, weekStart: o.weekStart, items: o.items.map((i) => ({ variantId: i.variantId, qty: i.qty })) }) },
  }),
  implement(updatePackageVersionRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const v = await loadVersion(db, input.id);
      if (v.status === "published") throw new ApiError(409, "version_published", "Unpublish the version before editing it");
      const set: Partial<typeof packageVersions.$inferInsert> = { updatedAt: new Date() };
      if (input.notes !== undefined) set.notes = input.notes;
      if (input.categoryBudgets !== undefined) set.categoryBudgets = input.categoryBudgets;
      await db.update(packageVersions).set(set).where(eq(packageVersions.id, input.id));
      await replaceItems(db, input.id, input.items);
      return versionDto(db, input.id);
    },
    audit: { action: "package_version.update", entityType: "package_version", entityId: (i) => i.id, after: (o) => ({ items: o.items.map((i) => ({ variantId: i.variantId, qty: i.qty })) }) },
  }),
  implement(publishPackageVersionRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      const v = await loadVersion(db, input.id);
      await assertVersionPublishable(db, v);
      await db.update(packageVersions).set({ status: "published", publishedAt: new Date(), updatedAt: new Date() }).where(eq(packageVersions.id, input.id));
      return versionDto(db, input.id);
    },
    audit: { action: "package_version.publish", entityType: "package_version", entityId: (i) => i.id },
  }),
  implement(unpublishPackageVersionRoute, {
    tags: ["packages"],
    handler: async ({ db, input }) => {
      await loadVersion(db, input.id);
      await db.update(packageVersions).set({ status: "draft", updatedAt: new Date() }).where(eq(packageVersions.id, input.id));
      return versionDto(db, input.id);
    },
    audit: { action: "package_version.unpublish", entityType: "package_version", entityId: (i) => i.id },
  }),
  implement(packageMarginRoute, { tags: ["packages"], handler: async ({ db, input }) => packageMargin(db, input.id, input.country) }),

  // ---- public
  implement(publicListPackagesRoute, { tags: ["shop"], handler: async ({ db, input }) => ({ packages: await listPublicPackages(db, input.country, input.locale, input.region) }) }),
  implement(publicGetPackageRoute, { tags: ["shop"], handler: async ({ db, input }) => getPublicPackage(db, input.slug, input.country, input.locale, input.date, input.region) }),

  // ---- cart
  implement(addCartPackageRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const { d, cart } = await ownOpenDelivery(db, uid, input.id);
      const [plan] = await db.select().from(packagePlans).where(eq(packagePlans.id, input.packagePlanId)).limit(1);
      if (!plan || plan.status !== "published" || plan.archivedAt) throw new ApiError(404, "not_found", "Package not found");
      const [a] = d.addressId ? await db.select({ c: addresses.countryCode }).from(addresses).where(eq(addresses.id, d.addressId)).limit(1) : [];
      const country = a?.c ?? cart.countryCode;
      if (country) {
        const [price] = await db.select().from(packagePlanPrices).where(and(eq(packagePlanPrices.planId, plan.id), eq(packagePlanPrices.countryCode, country))).limit(1);
        if (!price) throw new ApiError(409, "package_unavailable", "This package is not available in the delivery country");
      }
      const version = d.deliveryDate ? await resolveVersion(db, plan.id, d.deliveryDate) : null;
      if (d.addressId && !version) throw new ApiError(409, "package_unavailable", "This package has no menu for the delivery date");
      await setRegion(db, cart, input.region);
      // Region hiding is a storefront rule (what a region is shown), not a compliance control. Package items count like any other line.
      if (version) {
        const items = await db.select({ productId: productVariants.productId }).from(packageItems).innerJoin(productVariants, eq(productVariants.id, packageItems.variantId)).where(eq(packageItems.versionId, version.id));
        await assertNotHidden(db, cart.region, items.map((i) => i.productId));
      }
      await db.update(cartDeliveries).set({ packagePlanId: plan.id }).where(eq(cartDeliveries.id, d.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.add_package", ...cartAudit },
  }),
  implement(removeCartPackageRoute, {
    tags: ["cart"],
    handler: async ({ db, principal, input }) => {
      const uid = buyerId(principal);
      const { d, cart } = await ownOpenDelivery(db, uid, input.id);
      await db.update(cartDeliveries).set({ packagePlanId: null }).where(eq(cartDeliveries.id, d.id));
      await bumpCart(db, cart.id);
      return cartDto(db, uid);
    },
    audit: { action: "cart.remove_package", ...cartAudit },
  }),
];
