import { describe, expect, it } from "vitest";
import { countrySchema, defineRoute, listCountriesRoute } from "./index.js";
import { z } from "zod";

describe("schemas", () => {
  it("defineRoute returns its definition", () => {
    const r = defineRoute({ method: "GET", path: "/x", input: z.object({}), output: z.object({}), scope: "public" });
    expect(r.path).toBe("/x");
    expect(listCountriesRoute.method).toBe("GET");
  });
  it("validates a country", () => {
    const c = { code: "SE", enabled: true, addressSchema: { fields: [{ name: "street", required: true }], mapPin: "none" } };
    expect(countrySchema.parse(c).code).toBe("SE");
    expect(() => countrySchema.parse({ ...c, code: "SWE" })).toThrow();
  });
});

import { ALL_SCOPES, HUMAN_ONLY_SCOPES, ROLE_PERMISSIONS, STAFF_ROLES, hasScope, routeName, scopesForRoles } from "./index.js";

describe("rbac", () => {
  it("admin holds every scope; only admin manages staff; human-only scopes are real scopes", () => {
    expect(scopesForRoles(["admin"]).sort()).toEqual([...ALL_SCOPES].sort());
    for (const r of STAFF_ROLES.filter((x) => x !== "admin")) expect(ROLE_PERMISSIONS[r]).not.toContain("staff:manage");
    // Human-only means "never mintable into a token" (checked in auth-mcp tests), not "admin-only":
    // finance publishes prices as a signed-in human.
    expect(ROLE_PERMISSIONS.finance).toContain("pricing:publish");
    for (const s of HUMAN_ONLY_SCOPES) expect(ALL_SCOPES).toContain(s);
  });
  it("hasScope", () => {
    expect(hasScope([], "public")).toBe(true);
    expect(hasScope([], "tokens:manage")).toBe(false);
    expect(hasScope(["tokens:manage"], "tokens:manage")).toBe(true);
  });
  it("derives route names", () => {
    expect(routeName({ method: "GET", path: "/v1/admin/tokens/:id" })).toBe("get_admin_tokens_by_id");
    expect(routeName({ method: "GET", path: "/x", name: "n" })).toBe("n");
  });
});

describe("commerce schemas", () => {
  it("rejects unbalanced journal entries and floats", async () => {
    const { journalEntryInputSchema, moneySchema } = await import("./commerce.js");
    const line = (d: number, c: number) => ({ accountCode: "1000", debitMinor: d, creditMinor: c, currency: "USD" });
    const base = { postingKey: "k", sourceType: "payment", sourceId: "1" };
    expect(journalEntryInputSchema.safeParse({ ...base, lines: [line(100, 0), line(0, 100)] }).success).toBe(true);
    expect(journalEntryInputSchema.safeParse({ ...base, lines: [line(100, 0), line(0, 99)] }).success).toBe(false);
    expect(moneySchema.safeParse({ amountMinor: 1.5, currency: "USD" }).success).toBe(false);
  });
});

import { createStaffRoute } from "./index.js";
describe("staff routes", () => {
  it("accept exactly the STAFF_ROLES and are human-only", () => {
    for (const r of STAFF_ROLES) expect(createStaffRoute.input.safeParse({ email: "a@b.co", roles: [r], password: "x".repeat(12) }).success).toBe(true);
    expect(createStaffRoute.input.safeParse({ email: "a@b.co", roles: ["root"], password: "x".repeat(12) }).success).toBe(false);
    expect(createStaffRoute.input.safeParse({ email: "a@b.co", roles: ["ops"], password: "short" }).success).toBe(false);
    expect(HUMAN_ONLY_SCOPES).toContain(createStaffRoute.scope);
  });
});

describe("care scopes", () => {
  it("support can read and write care but not credit; credits are human-only", async () => {
    const { ROLE_PERMISSIONS } = await import("./index.js");
    expect(ROLE_PERMISSIONS.support).toEqual(expect.arrayContaining(["care:read", "care:write"]));
    expect(ROLE_PERMISSIONS.support).not.toContain("care:refund");
    expect(HUMAN_ONLY_SCOPES).toContain("care:refund");
  });
});

describe("alerts scopes and thresholds", () => {
  it("alerts:admin is human-only, finance reads alerts, thresholds are capped", async () => {
    const { alertThresholdsSchema, DEFAULT_ALERT_THRESHOLDS } = await import("./alerts.js");
    expect(HUMAN_ONLY_SCOPES).toContain("alerts:admin");
    expect(ROLE_PERMISSIONS.finance).toContain("alerts:read");
    expect(alertThresholdsSchema.safeParse(DEFAULT_ALERT_THRESHOLDS).success).toBe(true);
    expect(alertThresholdsSchema.safeParse({ ...DEFAULT_ALERT_THRESHOLDS, trialBalanceToleranceMinor: 101 }).success).toBe(false);
    expect(alertThresholdsSchema.safeParse({ ...DEFAULT_ALERT_THRESHOLDS, orderStuckMinutes: 1441 }).success).toBe(false);
    expect(alertThresholdsSchema.safeParse({ ...DEFAULT_ALERT_THRESHOLDS, careOpenHours: 169 }).success).toBe(false);
  });
});
