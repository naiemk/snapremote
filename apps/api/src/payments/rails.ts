import { FakeRail } from "./fake.js";
import { CryptoRail } from "./crypto.js";
import { HttpInvoiceProvider } from "./crypto-client.js";
import { FakeChainProvider, FAKE_CHAIN_WEBHOOK_SECRET } from "./crypto-fake.js";
import { PayPalRail, type PayPalEnv } from "./paypal.js";
import type { PaymentRail, RailName } from "./rail.js";

export class Rails {
  private map = new Map<RailName, PaymentRail>();
  constructor(
    rails: PaymentRail[],
    /** The rail used for new intents when the caller does not choose. */
    readonly defaultRail: RailName,
  ) {
    for (const r of rails) this.map.set(r.name, r);
    if (!this.map.has(defaultRail)) throw new Error(`default rail ${defaultRail} is not configured`);
  }
  all(): PaymentRail[] {
    return [...this.map.values()];
  }
  has(name: string): name is RailName {
    return this.map.has(name as RailName);
  }
  get(name: string): PaymentRail {
    const r = this.map.get(name as RailName);
    if (!r) throw new Error(`payment rail ${name} is not configured`);
    return r;
  }
}

/**
 * PayPal when PAYPAL_CLIENT_ID is set. Otherwise the fake rail, but only with allowFake (devMode and tests):
 * the fake rail's webhook secret is public, so it must never exist in production.
 */
export function railsFromEnv(env: NodeJS.ProcessEnv = process.env, opts: { allowFake?: boolean } = {}): Rails {
  const base = baseRailsFromEnv(env, opts);
  const crypto = cryptoRailFromEnv(env, opts);
  return crypto ? new Rails([...base.all(), crypto], base.defaultRail) : base;
}

/**
 * The crypto rail: the real provider when CRYPTO_PROVIDER_URL is set (then CRYPTO_API_KEY and CRYPTO_WEBHOOK_SECRET are
 * required), otherwise the in-process fake chain, only with allowFake.
 */
export function cryptoRailFromEnv(env: NodeJS.ProcessEnv, opts: { allowFake?: boolean }): CryptoRail | null {
  const url = env.CRYPTO_PROVIDER_URL;
  if (url) {
    const apiKey = env.CRYPTO_API_KEY;
    const webhookSecret = env.CRYPTO_WEBHOOK_SECRET;
    if (!apiKey || !webhookSecret) throw new Error("CRYPTO_API_KEY and CRYPTO_WEBHOOK_SECRET are required when CRYPTO_PROVIDER_URL is set");
    return new CryptoRail(new HttpInvoiceProvider({ baseUrl: url, apiKey }), { webhookSecret });
  }
  if (!opts.allowFake) return null;
  return new CryptoRail(new FakeChainProvider(), { webhookSecret: FAKE_CHAIN_WEBHOOK_SECRET, fake: true });
}

function baseRailsFromEnv(env: NodeJS.ProcessEnv, opts: { allowFake?: boolean }): Rails {
  const clientId = env.PAYPAL_CLIENT_ID;
  if (!clientId) {
    if (!opts.allowFake) throw new Error("PAYPAL_CLIENT_ID (with PAYPAL_CLIENT_SECRET and PAYPAL_WEBHOOK_ID) is required unless devMode: the fake payment rail is dev-only");
    return new Rails([new FakeRail()], "fake");
  }
  const clientSecret = env.PAYPAL_CLIENT_SECRET;
  const webhookId = env.PAYPAL_WEBHOOK_ID;
  if (!clientSecret || !webhookId) throw new Error("PAYPAL_CLIENT_SECRET and PAYPAL_WEBHOOK_ID are required when PAYPAL_CLIENT_ID is set");
  const penv = (env.PAYPAL_ENV ?? "sandbox") as PayPalEnv;
  if (penv !== "sandbox" && penv !== "live") throw new Error("PAYPAL_ENV must be sandbox or live");
  return new Rails(
    [new PayPalRail({ clientId, clientSecret, webhookId, env: penv, returnUrl: env.PAYPAL_RETURN_URL, cancelUrl: env.PAYPAL_CANCEL_URL })],
    "paypal",
  );
}

let current: Rails | null = null;
/** Process-wide rails, used by the route handlers. buildApp({ rails }) and tests set it explicitly. */
export function configureRails(r: Rails | null): void {
  current = r;
}
export function getRails(): Rails {
  if (!current) throw new Error("payment rails are not configured (buildApp configures them)");
  return current;
}
