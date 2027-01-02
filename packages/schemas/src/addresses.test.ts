import { describe, expect, it } from "vitest";
import { ADDRESS_FORMS, normalisePhone, validateAddress } from "./addresses.js";

const bad = (r: ReturnType<typeof validateAddress>) => (r.ok ? [] : r.issues.map((i) => i.path));

describe("US", () => {
  const ok = { street: "1 Main St", city: "Austin", state: "tx", zip: "78701" };
  it("accepts and normalises", () => {
    const r = validateAddress("US", { ...ok, zip: "78701-1234" });
    expect(r.ok && r.fields.state).toBe("TX");
  });
  it("rejects bad zip, state and unknown field", () => {
    expect(bad(validateAddress("US", { ...ok, zip: "7870" }))).toContain("fields.zip");
    expect(bad(validateAddress("US", { ...ok, state: "ZZ" }))).toContain("fields.state");
    expect(bad(validateAddress("US", { ...ok, foo: "x" }))).toContain("fields.foo");
  });
  it("requires street", () => expect(bad(validateAddress("US", { ...ok, street: " " }))).toContain("fields.street"));
  it("phone", () => {
    expect(normalisePhone("(415) 555-2671", "US")).toBe("+14155552671");
    expect(normalisePhone("123", "US")).toBeNull();
  });
});

describe("CA", () => {
  const ok = { street: "1 King St", city: "Toronto", province: "ON", postalCode: "m5v3l9" };
  it("normalises postal code", () => {
    const r = validateAddress("CA", ok);
    expect(r.ok && r.fields.postalCode).toBe("M5V 3L9");
  });
  it("rejects invalid", () => {
    expect(bad(validateAddress("CA", { ...ok, postalCode: "12345" }))).toContain("fields.postalCode");
    expect(bad(validateAddress("CA", { ...ok, province: "XX" }))).toContain("fields.province");
  });
  it("phone", () => expect(normalisePhone("416 555 0198", "CA")).toBe("+14165550198"));
});

describe("SE", () => {
  const ok = { street: "Drottninggatan 1", postalCode: "11151", city: "Stockholm" };
  it("normalises 111 51", () => {
    const r = validateAddress("SE", ok);
    expect(r.ok && r.fields.postalCode).toBe("111 51");
  });
  it("rejects", () => expect(bad(validateAddress("SE", { ...ok, postalCode: "1115" }))).toContain("fields.postalCode"));
  it("requires city", () => expect(bad(validateAddress("SE", { street: "x", postalCode: "111 51" }))).toContain("fields.city"));
  it("phone", () => {
    expect(normalisePhone("070-123 45 67", "SE")).toBe("+46701234567");
    expect(normalisePhone("0701234", "SE")).toBeNull();
  });
});

describe("AE", () => {
  const ok = { emirate: "Dubai", area: "Marina", building: "Tower 3" };
  it("pin is optional but validated", () => {
    expect(validateAddress("AE", ok).ok).toBe(true);
    expect(validateAddress("AE", ok, { lat: 25.08, lng: 55.14 }).ok).toBe(true);
    expect(bad(validateAddress("AE", ok, { lat: 95, lng: 55 }))).toContain("lat");
    expect(bad(validateAddress("AE", ok, { lat: 25 }))).toContain("lat");
  });
  it("emirate from list; no postcode field", () => {
    expect(bad(validateAddress("AE", { ...ok, emirate: "Cairo" }))).toContain("fields.emirate");
    expect(ADDRESS_FORMS.AE.fields.some((f) => /post/i.test(f.name))).toBe(false);
    expect(ADDRESS_FORMS.AE.pin).toBe("recommended");
  });
  it("phone", () => expect(normalisePhone("050 123 4567", "AE")).toBe("+971501234567"));
});

describe("TR", () => {
  const ok = { province: "İstanbul", district: "Kadıköy", neighbourhood: "Caferağa", street: "Moda Cd.", buildingNo: "5", postalCode: "34710" };
  it("accepts", () => expect(validateAddress("TR", ok).ok).toBe(true));
  it("rejects bad province and postal code", () => {
    expect(bad(validateAddress("TR", { ...ok, province: "Atlantis" }))).toContain("fields.province");
    expect(bad(validateAddress("TR", { ...ok, postalCode: "3471" }))).toContain("fields.postalCode");
  });
  it("requires buildingNo", () => expect(bad(validateAddress("TR", { ...ok, buildingNo: "" }))).toContain("fields.buildingNo"));
  it("phone", () => expect(normalisePhone("0532 123 45 67", "TR")).toBe("+905321234567"));
});

describe("IR", () => {
  const ok = { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
  it("pin is recommended, not required", () => {
    expect(ADDRESS_FORMS.IR.pin).toBe("recommended");
    expect(validateAddress("IR", ok)).toMatchObject({ ok: true, lat: null, pinRequired: false });
    expect(validateAddress("IR", ok, { lat: 35.7, lng: 51.4, accuracyM: 20 })).toMatchObject({ ok: true, pinRequired: false, accuracyM: 20 });
  });
  it("postal code optional, 10 digits, Persian digits accepted", () => {
    const pin = { lat: 35.7, lng: 51.4 };
    expect(validateAddress("IR", { ...ok, postalCode: "" }, pin).ok).toBe(true);
    expect(bad(validateAddress("IR", { ...ok, postalCode: "123" }, pin))).toContain("fields.postalCode");
    const r = validateAddress("IR", { ...ok, postalCode: "۱۲۳۴۵۶۷۸۹۰" }, pin);
    expect(r.ok && r.fields.postalCode).toBe("1234567890");
  });
  it("requires plaque", () => expect(bad(validateAddress("IR", { ...ok, plaque: "" }, { lat: 35.7, lng: 51.4 }))).toContain("fields.plaque"));
  it("phone", () => expect(normalisePhone("0912 345 6789", "IR")).toBe("+989123456789"));
});
