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
