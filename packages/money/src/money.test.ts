import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { add, allocate, divRoundHalfEven, format, money, mulRatio, sub, toDecimalString } from "./index.js";

describe("money", () => {
  it("adds and subtracts, rejecting mixed currencies", () => {
    expect(add(money(150, "USD"), money(275, "USD")).amountMinor).toBe(425n);
    expect(sub(money(100, "USD"), money(275, "USD")).amountMinor).toBe(-175n);
    expect(() => add(money(1, "USD"), money(1, "SEK"))).toThrow(TypeError);
  });

  it("rounds half to even", () => {
    expect(divRoundHalfEven(5n, 2n)).toBe(2n);
    expect(divRoundHalfEven(7n, 2n)).toBe(4n);
    expect(divRoundHalfEven(-5n, 2n)).toBe(-2n);
    expect(divRoundHalfEven(-7n, 2n)).toBe(-4n);
    expect(divRoundHalfEven(11n, 4n)).toBe(3n);
  });

  it("multiplies by a ratio", () => {
    expect(mulRatio(money(1000, "USD"), 1n, 3n).amountMinor).toBe(333n);
    expect(mulRatio(money(5, "USD"), 1n, 2n).amountMinor).toBe(2n);
  });

  it("formats by locale and exponent", () => {
    expect(format(money(123456, "USD"), "en-US")).toBe("$1,234.56");
    expect(format(money(-5, "USD"), "en-US")).toBe("-$0.05");
    expect(format(money(1234567, "IRR"), "en-US").replace(/\u00a0/g, " ")).toBe("IRR 1,234,567");
    expect(toDecimalString(money(5, "USD"))).toBe("0.05");
  });

  it("allocates with largest remainder", () => {
    expect(allocate(money(100, "USD"), [1n, 1n, 1n]).map((x) => x.amountMinor)).toEqual([34n, 33n, 33n]);
    expect(allocate(money(5, "USD"), [0n, 1n]).map((x) => x.amountMinor)).toEqual([0n, 5n]);
  });

  it("property: allocate sums exactly and each part is within 1 of its ideal share", () => {
    const weights = fc.array(fc.bigInt({ min: 0n, max: 1000n }), { minLength: 1, maxLength: 12 })
      .filter((w) => w.some((x) => x > 0n));
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }), weights, (amt, ws) => {
        const parts = allocate(money(amt, "USD"), ws);
        expect(parts.reduce((s, p) => s + p.amountMinor, 0n)).toBe(amt);
        const total = ws.reduce((s, x) => s + x, 0n);
        parts.forEach((p, i) => {
          const ideal = (amt * (ws[i] as bigint)) / total;
          const diff = p.amountMinor - ideal;
          expect(diff >= -1n && diff <= 1n).toBe(true);
        });
      }),
    );
  });

  it("property: add then sub round-trips; rounding error is at most half a unit", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), (a, b) => {
        expect(sub(add(money(a, "SEK"), money(b, "SEK")), money(b, "SEK")).amountMinor).toBe(a);
      }),
    );
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n }), fc.bigInt({ min: 1n, max: 10n ** 6n }), (n, d) => {
        const q = divRoundHalfEven(n, d);
        expect((q * d - n) * 2n <= d && (n - q * d) * 2n <= d).toBe(true);
      }),
    );
  });
});

import { fromDecimalString as fds } from "./index.js";
describe("fromDecimalString", () => {
  it("parses exactly", () => {
    expect(fds("12.05", "USD").amountMinor).toBe(1205n);
    expect(fds("7.1", "USD").amountMinor).toBe(710n);
    expect(fds("-3", "USD").amountMinor).toBe(-300n);
    expect(fds("1000", "IRR").amountMinor).toBe(1000n);
    expect(fds("1.500", "USD").amountMinor).toBe(150n);
  });
  it("rejects garbage and excess precision", () => {
    expect(() => fds("1.005", "USD")).toThrow();
    expect(() => fds("abc", "USD")).toThrow();
    expect(() => fds("1e3", "USD")).toThrow();
  });
});

import { currencyForCountry } from "./index.js";
describe("currencyForCountry", () => {
  it("charges every country, and an unknown one, in EUR", () => {
    for (const c of ["SE", "CA", "US", "AE", "TR", "IR"]) expect(currencyForCountry(c)).toBe("EUR");
    expect(currencyForCountry(null)).toBe("EUR");
    expect(currencyForCountry(undefined)).toBe("EUR");
  });
});
