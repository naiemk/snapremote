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
