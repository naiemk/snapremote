/**
 * Money is an integer count of minor units plus an ISO 4217 currency code.
 * No floating point is used anywhere in amounts: all math is bigint.
 */
export type Currency = string;

export interface Money {
  readonly amountMinor: bigint;
  readonly currency: Currency;
}

/** Minor-unit exponent per currency. Unknown codes default to 2. IRR is kept in rials (0 decimals). */
const EXPONENTS: Record<string, number> = {
  USD: 2, CAD: 2, SEK: 2, AED: 2, TRY: 2, EUR: 2, GBP: 2, IRR: 0, JPY: 0,
};

/** Currencies the platform can book (the keys of the exponent table). */
export const SUPPORTED_CURRENCIES: readonly Currency[] = Object.keys(EXPONENTS);

/**
 * The currency an order for a delivery country is priced and charged in: EUR for every country (and when the country is not known yet).
 * USD stays a supported currency for existing orders, ledger rows and wallets, but nothing new is priced in it.
 * A pure lookup on the country code: there is no FX conversion anywhere, each country has its own price list in its own currency.
 */
export function currencyForCountry(countryCode: string | null | undefined): Currency {
  void countryCode;
  return "EUR";
}

export function exponent(currency: Currency): number {
  return EXPONENTS[currency] ?? 2;
}

export function money(amountMinor: bigint | number, currency: Currency): Money {
  if (typeof amountMinor === "number" && !Number.isSafeInteger(amountMinor)) {
    throw new RangeError("amountMinor must be a safe integer or a bigint");
  }
  return { amountMinor: BigInt(amountMinor), currency };
}

function assertSame(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSame(a, b);
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency };
}

export function sub(a: Money, b: Money): Money {
  assertSame(a, b);
  return { amountMinor: a.amountMinor - b.amountMinor, currency: a.currency };
}

/** Divide n by d (d > 0) rounding half to even. */
export function divRoundHalfEven(n: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  if (d < 0n) { n = -n; d = -d; }
  const neg = n < 0n;
  const abs = neg ? -n : n;
  let q = abs / d;
  const r2 = (abs % d) * 2n;
  if (r2 > d || (r2 === d && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** Multiply by the ratio num/den with banker's rounding. */
export function mulRatio(m: Money, num: bigint, den: bigint): Money {
  return { amountMinor: divRoundHalfEven(m.amountMinor * num, den), currency: m.currency };
}

/**
 * Split an amount by integer weights (largest remainder). The parts always sum exactly to the input.
 * Ties on the remainder go to the earlier part.
 */
export function allocate(m: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0) throw new RangeError("allocate needs at least one weight");
  if (weights.some((w) => w < 0n)) throw new RangeError("weights must be non-negative");
  const total = weights.reduce((s, w) => s + w, 0n);
  if (total === 0n) throw new RangeError("weights must not all be zero");
  const neg = m.amountMinor < 0n;
  const abs = neg ? -m.amountMinor : m.amountMinor;
  const shares = weights.map((w) => (abs * w) / total);
  let left = abs - shares.reduce((s, x) => s + x, 0n);
  const order = weights
    .map((w, i) => ({ i, rem: (abs * w) % total }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (const { i } of order) {
    if (left === 0n) break;
    shares[i] = (shares[i] as bigint) + 1n;
    left -= 1n;
  }
  return shares.map((s) => ({ amountMinor: neg ? -s : s, currency: m.currency }));
}

/** Decimal string of the amount, e.g. "-12.05". Exact (no floats). */
export function toDecimalString(m: Money): string {
  const e = exponent(m.currency);
  const neg = m.amountMinor < 0n;
  const s = (neg ? -m.amountMinor : m.amountMinor).toString().padStart(e + 1, "0");
  const body = e === 0 ? s : `${s.slice(0, -e)}.${s.slice(-e)}`;
  return neg ? `-${body}` : body;
}

export function format(m: Money, locale: string): string {
  const e = exponent(m.currency);
  const nf = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: m.currency,
    minimumFractionDigits: e,
    maximumFractionDigits: e,
  });
  // Intl.NumberFormat accepts decimal strings and formats them exactly.
  return nf.format(toDecimalString(m) as unknown as number);
}

/** Parses an exact decimal string ("12.05", "-3", "7.1") into minor units. Rejects more fractional digits than the currency allows. */
export function fromDecimalString(s: string, currency: Currency): Money {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(s.trim());
  if (!m) throw new RangeError(`Invalid decimal amount: ${s}`);
  const e = exponent(currency);
  const frac = m[3] ?? "";
  if (frac.length > e) {
    if (/[1-9]/.test(frac.slice(e))) throw new RangeError(`Too many decimals for ${currency}: ${s}`);
  }
  const minor = BigInt(m[2] + frac.slice(0, e).padEnd(e, "0"));
  return { amountMinor: m[1] ? -minor : minor, currency };
}
