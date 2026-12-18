import { eq } from "drizzle-orm";
import { settings } from "@snapremote/db";
import { ApiError } from "../errors.js";
import type { DbExec } from "../audit.js";
import type { RailName } from "./rail.js";

export const PAYMENT_RAILS_KEY = "payments.rails";
/** Rails that move money through a card processor: hidden when the kill switch is on. */
export const CARD_RAILS: readonly string[] = ["paypal", "fake"];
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
  return base.filter((r) => configured.includes(r) && !(s.cardKillSwitch.enabled && CARD_RAILS.includes(r)));
}

/** Refuses to start a payment on a card rail while the kill switch is on. */
export async function assertRailAllowed(db: Pick<DbExec, "select">, rail: RailName): Promise<void> {
  if (!CARD_RAILS.includes(rail)) return;
  const s = await loadRailSettings(db);
  if (s.cardKillSwitch.enabled) throw new ApiError(409, "rail_unavailable", "Card payments are temporarily unavailable. Pay with crypto or your wallet.");
}
