import { getRegionRulesRoute, setRegionRulesRoute } from "@snapremote/schemas";
import { products } from "@snapremote/db";
import { inArray } from "drizzle-orm";
import { ApiError } from "../errors.js";
import { implement, type RouteImpl } from "../registry.js";
import { loadRegionRules, saveRegionRules } from "../regions.js";

export const regionRoutes: RouteImpl[] = [
  implement(getRegionRulesRoute, { tags: ["admin"], handler: async ({ db }) => ({ rules: await loadRegionRules(db) }) }),
  // PUT replaces only the regions sent, so it is idempotent by nature (no Idempotency-Key needed).
  implement(setRegionRulesRoute, {
    tags: ["admin"],
    handler: async ({ db, input }) => {
      const ids = [...new Set(Object.values(input.rules).flatMap((r) => r?.hiddenProductIds ?? []))];
      if (ids.length) {
        const found = new Set((await db.select({ id: products.id }).from(products).where(inArray(products.id, ids))).map((r) => r.id));
        const unknown = ids.filter((i) => !found.has(i));
        if (unknown.length) throw new ApiError(400, "invalid_reference", `Unknown product ids: ${unknown.join(", ")}`);
      }
      return { rules: await saveRegionRules(db, input.rules) };
    },
    // Region hiding is a storefront rule (what each region is shown), not a compliance control.
    audit: { action: "region_rules.set", entityType: "region_rules", entityId: () => "region_rules", before: async ({ db }) => loadRegionRules(db), after: (o) => o.rules },
  }),
];
