import {
  getCryptoInvoiceRoute,
  getPaymentRailSettingsRoute,
  getPaymentRailsRoute,
  hasScope,
  setCardRailKillSwitchRoute,
  setCountryRailsRoute,
  simulateCryptoPaymentRoute,
  type CryptoInvoiceDto,
} from "@snapremote/schemas";
import { cryptoInvoices, paymentIntents, type Db } from "@snapremote/db";
import { eq } from "drizzle-orm";
import type { Principal } from "../auth/principal.js";
import { ApiError } from "../errors.js";
import { CryptoRail } from "../payments/crypto.js";
import { FakeChainProvider } from "../payments/crypto-fake.js";
import { syncInvoice, type InvoiceRow } from "../payments/crypto-settle.js";
import { CARD_RAILS, effectiveRails, loadRailSettings, updateRailSettings, type RailSettings } from "../payments/rail-settings.js";
import { getRails } from "../payments/rails.js";
import { implement, type RouteImpl } from "../registry.js";
import { num } from "./payments.js";

const settingsDto = (s: RailSettings) => s;

async function dto(db: Db, inv: InvoiceRow): Promise<CryptoInvoiceDto> {
  let orderId: string | null = null;
  if (inv.intentId) orderId = (await db.select({ o: paymentIntents.orderId }).from(paymentIntents).where(eq(paymentIntents.id, inv.intentId)).limit(1))[0]?.o ?? null;
  const rails = getRails();
  const rail = rails.has("crypto") ? (rails.get("crypto") as CryptoRail) : null;
  return {
    id: inv.id,
    providerId: inv.providerId,
    orderId,
    topupId: inv.topupId,
    state: inv.state as CryptoInvoiceDto["state"],
    currency: inv.currency as CryptoInvoiceDto["currency"],
    amountMinor: num(inv.amountMinor),
    receivedMinor: num(inv.receivedMinor),
    asset: inv.asset as CryptoInvoiceDto["asset"],
    assetAmount: inv.assetAmount,
    network: inv.network,
    address: inv.address,
    hostedUrl: inv.hostedUrl,
    expiresAt: inv.expiresAt.toISOString(),
    anomaly: inv.anomaly,
    simulatable: Boolean(rail?.isFake),
  };
}

async function ownInvoice(db: Db, p: Principal | null, providerId: string): Promise<InvoiceRow> {
  const [inv] = await db.select().from(cryptoInvoices).where(eq(cryptoInvoices.providerId, providerId)).limit(1);
  // A stranger's invoice is indistinguishable from a missing one.
  if (!inv || !p || (inv.userId !== p.id && !hasScope(p.scopes, "payments:read"))) throw new ApiError(404, "not_found", "Invoice not found");
  return inv;
}

async function refreshed(db: Db, p: Principal | null, providerId: string): Promise<InvoiceRow> {
  let inv = await ownInvoice(db, p, providerId);
  const rails = getRails();
  // Webhooks and the poll keep invoices fresh; a status read only syncs if the last check is older than 15 s.
  const stale = !inv.lastCheckedAt || Date.now() - inv.lastCheckedAt.getTime() >= 15_000;
  if (stale && (inv.state === "open" || inv.state === "underpaid")) {
    try {
      await syncInvoice(db, rails, inv);
    } catch {
      // Provider unreachable: show what we know; the poll job retries.
    }
    inv = await ownInvoice(db, p, providerId);
  }
  return inv;
}

export const cryptoRouteImpls: RouteImpl[] = [
  implement(getPaymentRailsRoute, {
    tags: ["payments"],
    handler: async ({ db, input }) => {
      const s = await loadRailSettings(db);
      const rails = getRails();
      const configured = [...rails.all().map((r) => r.name as string), "wallet"];
      const list = effectiveRails(s, input.country ?? null, configured);
      return { country: input.country?.toUpperCase() ?? null, rails: list, cardRailsHidden: s.cardKillSwitch.enabled, cryptoAssets: (rails.has("crypto") ? ["USDC", "USDT"] : []) as ("USDC" | "USDT")[] };
    },
  }),

  implement(getPaymentRailSettingsRoute, {
    tags: ["payments"],
    handler: async ({ db }) => settingsDto(await loadRailSettings(db)),
  }),

  implement(setCardRailKillSwitchRoute, {
    tags: ["payments"],
    // Kill switch: human admins only, never an agent tool.
    mcp: false,
    handler: async ({ db, input, principal }) => {
      const at = new Date().toISOString();
      return settingsDto(await updateRailSettings(db, (s) => ({ ...s, cardKillSwitch: { enabled: input.enabled, reason: input.reason, at, by: principal?.id ?? null } })));
    },
    audit: {
      action: "payments.card_kill_switch",
      entityType: "payment_rails",
      entityId: () => "card",
      before: async ({ db }) => (await loadRailSettings(db)).cardKillSwitch,
      after: (o, i) => ({ enabled: o.cardKillSwitch.enabled, reason: i.reason, hides: CARD_RAILS }),
    },
  }),

  implement(setCountryRailsRoute, {
    tags: ["payments"],
    mcp: false,
    handler: async ({ db, input }) => {
      return settingsDto(await updateRailSettings(db, (s) => ({ ...s, countries: { ...s.countries, [input.code.toUpperCase()]: input.rails } })));
    },
    audit: {
      action: "payments.country_rails",
      entityType: "payment_rails",
      entityId: (i) => i.code.toUpperCase(),
      before: async ({ db, input }) => (await loadRailSettings(db)).countries[input.code.toUpperCase()] ?? null,
      after: (_o, i) => ({ rails: i.rails, reason: i.reason }),
    },
  }),

  implement(getCryptoInvoiceRoute, {
    tags: ["payments"],
    handler: async ({ db, input, principal }) => dto(db as unknown as Db, await refreshed(db as unknown as Db, principal, input.providerId)),
  }),

  implement(simulateCryptoPaymentRoute, {
    tags: ["payments"],
    // Dev tool: never exposed to agents.
    mcp: false,
    handler: async ({ db, input, principal }) => {
      const pool = db as unknown as Db;
      // Only staff who can handle payments, or allowlisted buyers, may fake a payment; never when fake rails are off.
      const staff = !!principal && hasScope(principal.scopes, "payments:refund");
      if (getRails().fakeRailsMode() === "off" || !(staff || (principal?.type === "user" && getRails().fakeAllowedFor(principal.email)))) throw new ApiError(404, "not_found", "Not found");
      const inv = await ownInvoice(pool, principal, input.providerId);
      const rails = getRails();
      const rail = rails.has("crypto") ? (rails.get("crypto") as CryptoRail) : null;
      if (!rail?.isFake || !(rail.provider instanceof FakeChainProvider)) throw new ApiError(404, "not_found", "Not found");
      const chain = rail.provider;
      switch (input.scenario) {
        case "exact": chain.payExact(inv.providerId); break;
        case "under": chain.payUnder(inv.providerId); break;
        case "over": chain.payOver(inv.providerId); break;
        case "late": chain.payLate(inv.providerId); break;
        case "expire": chain.expire(inv.providerId); break;
      }
      await syncInvoice(pool, rails, inv);
      return dto(pool, await ownInvoice(pool, principal, input.providerId));
    },
    audit: { action: "crypto.simulate", entityType: "crypto_invoice", entityId: (i) => i.providerId },
  }),
];
