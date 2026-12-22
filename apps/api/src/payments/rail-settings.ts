import { eq } from "drizzle-orm";
import { settings, type Db } from "@snapremote/db";
import { ApiError } from "../errors.js";
import type { DbExec } from "../audit.js";
import type { RailName } from "./rail.js";

export const PAYMENT_RAILS_KEY = "payments.rails";
/** Rails that move money through a card processor: hidden when the kill switch is on. */
export const CARD_RAILS: readonly string[] = ["paypal", "fake"];
/** "crypto" is only effective when the rail is registered (CRYPTO_RAIL_ENABLED=1); effectiveRails filters by what is configured. */
export const DEFAULT_RAILS = ["paypal", "crypto", "wallet"] as const;

export interface RailSettings {
  /** Enabled rails per country code; a country without an entry uses `defaults`. */
  countries: Record<string, string[]>;
  defaults: string[];
  cardKillSwitch: { enabled: boolean; reason: string | null; at: string | null; by: string | null };
}

export const EMPTY_RAIL_SETTINGS: RailSettings = {
  countries: {},
  defaults: [...DEFAULT_RAILS],
  cardKillSwitch: { enabled: false, reason: null, at: null, by: null },
};

export async function loadRailSettings(db: Pick<DbExec, "select">): Promise<RailSettings> {
  const [row] = await db.select().from(settings).where(eq(settings.key, PAYMENT_RAILS_KEY)).limit(1);
  const v = (row?.value ?? {}) as Partial<RailSettings>;
  return {
    countries: v.countries ?? {},
    defaults: v.defaults ?? [...DEFAULT_RAILS],
    cardKillSwitch: { ...EMPTY_RAIL_SETTINGS.cardKillSwitch, ...(v.cardKillSwitch ?? {}) },
  };
}

export async function saveRailSettings(db: Pick<DbExec, "insert">, s: RailSettings): Promise<void> {
  await db.insert(settings).values({ key: PAYMENT_RAILS_KEY, value: s }).onConflictDoUpdate({ target: settings.key, set: { value: s, updatedAt: new Date() } });
}

/** The rails a buyer may use for a country, after the kill switch. `configured` is what the process actually has. */
export function effectiveRails(s: RailSettings, country: string | null, configured: readonly string[]): string[] {
  const base = (country ? s.countries[country.toUpperCase()] : undefined) ?? s.defaults;
  // In dev the fake rail stands in for the card processor: offer it wherever paypal is offered and paypal is not configured.
  const withFake = configured.includes("fake") && !configured.includes("paypal") ? base.map((r) => (r === "paypal" ? "fake" : r)) : base;
  return [...new Set(withFake)].filter((r) => configured.includes(r) && !(s.cardKillSwitch.enabled && CARD_RAILS.includes(r)));
}

/** Refuses to start a payment on a card rail while the kill switch is on. */
export async function assertRailAllowed(db: Pick<DbExec, "select">, rail: RailName, country: string | readonly string[] | null = null): Promise<void> {
  const s = await loadRailSettings(db);
  if (CARD_RAILS.includes(rail) && s.cardKillSwitch.enabled) throw new ApiError(409, "rail_unavailable", "Card payments are temporarily unavailable. Pay with your wallet.");
  // A market with its own list is enforced; markets without one follow the defaults, which only the kill switch narrows.
  // Several countries (an order with deliveries in more than one): every one must allow the rail.
  // ("fake" is the dev stand-in for a card rail and is exempt.) No known country (a top-up before any address is saved): the most restrictive reading, the rail must be enabled in the default market.
  const list = typeof country === "string" ? [country] : [...(country ?? [])];
  if (list.length === 0 && rail !== "fake" && !s.defaults.includes(rail)) throw new ApiError(409, "rail_unavailable", "This payment method is not available in your country.");
  for (const c of list) {
    const own = s.countries[c.toUpperCase()];
    if (own && !own.includes(rail)) throw new ApiError(409, "rail_unavailable", "This payment method is not available in your country.");
  }
}

/**
 * Read-modify-write of the settings row under a row lock, so concurrent kill-switch and country updates cannot revert each other.
 * Pass the pool (it opens a transaction) or an open transaction.
 */
export async function updateRailSettings(db: Db | DbExec, fn: (s: RailSettings) => RailSettings): Promise<RailSettings> {
  const run = async (tx: DbExec): Promise<RailSettings> => {
    await tx.insert(settings).values({ key: PAYMENT_RAILS_KEY, value: EMPTY_RAIL_SETTINGS }).onConflictDoNothing();
    await tx.select().from(settings).where(eq(settings.key, PAYMENT_RAILS_KEY)).for("update");
    const next = fn(await loadRailSettings(tx));
    await saveRailSettings(tx, next);
    return next;
  };
  const pool = db as Partial<Db>;
  return pool.transaction ? (db as Db).transaction((tx) => run(tx as unknown as DbExec)) : run(db as DbExec);
}
