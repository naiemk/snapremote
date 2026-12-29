// Pure helpers shared by the shop tracker (first pass, in the browser) and the API (authoritative pass).
// No imports: the shop pulls this file on its own (`@snapremote/schemas/analytics-scrub`).

export const LABEL_MAX = 80;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
/** A phone-looking run: optional +, then digits that may be separated by spaces, dots, dashes or brackets (6+ digits overall is checked below). */
const PHONE = /[+(]?\d[\d\s().-]{4,}\d/g;
const LONG_DIGITS = /\d{6,}/g;

/** Visible text -> a safe label: emails, phone numbers and digit runs of 6 or more are removed; whitespace collapsed; max 80 chars. */
export function scrubLabel(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let s = raw.replace(EMAIL, "").replace(PHONE, (m) => (m.replace(/\D/g, "").length >= 6 ? "" : m)).replace(LONG_DIGITS, "");
  s = s.replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  return s.length > LABEL_MAX ? s.slice(0, LABEL_MAX) : s;
}

/** Path segments that carry a secret or a personal id: the value after them is replaced so it never reaches analytics. */
const MASKED_PREFIXES = new Set(["t", "confirm", "claim", "orders", "recipients"]);

/** A URL or path -> a bare path: no origin, query or hash; secret-bearing segments masked; digit runs of 6+ masked. */
export function safePath(raw: string): string {
  let p = raw;
  const q = p.search(/[?#]/);
  if (q >= 0) p = p.slice(0, q);
  // mailto:, tel: and friends carry an address or number: never keep them.
  if (/^[a-z][a-z0-9+.-]*:/i.test(p) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) return "/:external";
  p = p.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "");
  if (!p.startsWith("/")) p = `/${p}`;
  const segs = p.split("/");
  for (let i = 2; i < segs.length; i++) {
    if (MASKED_PREFIXES.has(segs[i - 1]!.toLowerCase()) && segs[i] && segs[i] !== "report") segs[i] = ":id";
  }
  return segs.join("/").replace(LONG_DIGITS, ":n").slice(0, 300) || "/";
}
