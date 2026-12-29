import { getRegionRulesRoute, setRegionRulesRoute } from "@snapremote/schemas";
import { implement, type RouteImpl } from "../registry.js";
import { loadRegionRules, saveRegionRules } from "../regions.js";

export const regionRoutes: RouteImpl[] = [
  implement(getRegionRulesRoute, { tags: ["admin"], handler: async ({ db }) => ({ rules: await loadRegionRules(db) }) }),
  // PUT replaces only the regions sent, so it is idempotent by nature (no Idempotency-Key needed).
  implement(setRegionRulesRoute, {
    tags: ["admin"],
    handler: async ({ db, input }) => ({ rules: await saveRegionRules(db, input.rules) }),
    audit: { action: "region_rules.set", entityType: "region_rules", entityId: () => "region_rules" },
  }),
];
