import { z } from "zod";
import { defineRoute } from "./route.js";

/** Buyer regions. There is one catalog (delivered to Iran); a region only tunes what the buyer sees. */
export const REGIONS = ["NA", "EU", "AE", "TR", "SE"] as const;
export const regionSchema = z.enum(REGIONS);
export type Region = z.infer<typeof regionSchema>;

/** Per-region rules. Extensible later (display currency, fees, taxes); by default nothing differs. */
export const regionRuleSchema = z.object({ hiddenProductIds: z.array(z.string().uuid()).max(2000).default([]) });
export type RegionRule = z.infer<typeof regionRuleSchema>;
export const regionRulesSchema = z.object({
  NA: regionRuleSchema,
  EU: regionRuleSchema,
  AE: regionRuleSchema,
  TR: regionRuleSchema,
  SE: regionRuleSchema,
});
export type RegionRules = z.infer<typeof regionRulesSchema>;

export const getRegionRulesRoute = defineRoute({
  name: "get_region_rules",
  method: "GET",
  path: "/v1/admin/region-rules",
  input: z.object({}),
  output: z.object({ rules: regionRulesSchema }),
  scope: "catalog:read",
});
export const setRegionRulesRoute = defineRoute({
  name: "set_region_rules",
  method: "PUT",
  path: "/v1/admin/region-rules",
  input: z.object({ rules: regionRulesSchema.partial() }),
  output: z.object({ rules: regionRulesSchema }),
  scope: "catalog:write",
});
