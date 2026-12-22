import { FakeRail } from "./fake.js";
import { CryptoRail } from "./crypto.js";
import { HttpInvoiceProvider } from "./crypto-client.js";
import { FakeChainProvider } from "./crypto-fake.js";
import { ApiError } from "../errors.js";
import { PayPalRail, type PayPalEnv } from "./paypal.js";
import type { PaymentRail, RailName } from "./rail.js";

export type FakeRailsMode = "off" | "allowlist" | "all";

export class Rails {
  private map = new Map<RailName, PaymentRail>();
  private policyMode: FakeRailsMode = "off";
  private policyEmails: string[] = [];
  private topupMaxMinor = 50_000n;
  /** Per-instance fake-rail policy (set by buildApp from FAKE_RAILS / FAKE_RAIL_EMAILS). Default: no fake rail for anyone. */
  configurePolicy(mode: FakeRailsMode, emails: string[] = []): this {
    this.policyMode = mode;
    this.policyEmails = emails.map((e) => e.trim().toLowerCase()).filter(Boolean);
    return this;
  }
  fakeRailsMode(): FakeRailsMode {
    return this.policyMode;
  }
  /** True when this buyer may use the fake rails. Entries are exact emails or "*@domain". */
  fakeAllowedFor(email: string | null | undefined): boolean {
    if (this.policyMode === "all") return true;
    if (this.policyMode === "off" || !email) return false;
    const e = email.toLowerCase();
    return this.policyEmails.some((x) => (x.startsWith("*@") ? e.endsWith(x.slice(1)) : x === e));
  }
  /** Is this rail a fake (fake card, or the in-process fake chain)? */
  isFake(name: string): boolean {
    if (name === "fake") return true;
    return name === "crypto" && this.map.has("crypto") && !!(this.map.get("crypto") as { isFake?: boolean }).isFake;
  }
  /** Largest single wallet top-up, in minor units of the wallet currency (WALLET_TOPUP_MAX_MINOR). */
  configureTopupMax(minor: number | bigint): this {
    this.topupMaxMinor = BigInt(minor);
    return this;
  }
  topupMax(): bigint {
    return this.topupMaxMinor;
  }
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
export interface RailsOpts {
  allowFake?: boolean;
  /** Secret the fake rail and fake chain webhooks must present (FAKE_WEBHOOK_SECRET). Without it fake webhooks are always refused. */
  fakeWebhookSecret?: string;
  /** FAKE_RAILS=allowlist: offer PayPal (default) and the fake rail side by side when PayPal is configured. */
  dual?: boolean;
}

/**
 * The rail a buyer ends up on. Fake rails (fake card, fake chain) are refused to buyers outside the policy.
 * Allowlisted buyers default to the fake rail in allowlist mode; everyone else gets the default rail.
 */
export function resolveRail(rails: Rails, requested: RailName | undefined, email: string | null | undefined): RailName | undefined {
  const allowed = rails.fakeAllowedFor(email);
  const refuse = (n: string): never => {
    throw new ApiError(409, "rail_unavailable", `Payment method ${n} is not available`);
  };
  const isFake = (n: RailName): boolean => rails.isFake(n);
  let eff = requested;
  if (!eff && rails.fakeRailsMode() === "allowlist" && allowed && rails.has("fake")) eff = "fake";
  const check = eff ?? rails.defaultRail;
  if (isFake(check) && !allowed) refuse(check);
  return eff;
}

export function railsFromEnv(env: NodeJS.ProcessEnv = process.env, opts: RailsOpts = {}): Rails {
  const base = baseRailsFromEnv(env, opts);
  // Product decision: SnapRemote does not accept crypto. The rail exists only behind an explicit opt-in flag (never set in deploys).
  const crypto = env.CRYPTO_RAIL_ENABLED === "1" ? cryptoRailFromEnv(env, opts) : null;
  return crypto ? new Rails([...base.all(), crypto], base.defaultRail) : base;
}

/**
 * The crypto rail: the real provider when CRYPTO_PROVIDER_URL is set (then CRYPTO_API_KEY and CRYPTO_WEBHOOK_SECRET are
 * required), otherwise the in-process fake chain, only with allowFake.
 */
export function cryptoRailFromEnv(env: NodeJS.ProcessEnv, opts: RailsOpts): CryptoRail | null {
  const url = env.CRYPTO_PROVIDER_URL;
  if (url) {
    const apiKey = env.CRYPTO_API_KEY;
    const webhookSecret = env.CRYPTO_WEBHOOK_SECRET;
    if (!apiKey || !webhookSecret) throw new Error("CRYPTO_API_KEY and CRYPTO_WEBHOOK_SECRET are required when CRYPTO_PROVIDER_URL is set");
    return new CryptoRail(new HttpInvoiceProvider({ baseUrl: url, apiKey }), { webhookSecret });
  }
  if (!opts.allowFake || !opts.fakeWebhookSecret) return null;
  return new CryptoRail(new FakeChainProvider({ webhookSecret: opts.fakeWebhookSecret }), { webhookSecret: opts.fakeWebhookSecret, fake: true });
}

function baseRailsFromEnv(env: NodeJS.ProcessEnv, opts: RailsOpts): Rails {
  const clientId = env.PAYPAL_CLIENT_ID;
  if (!clientId) {
    if (!opts.allowFake) throw new Error("PAYPAL_CLIENT_ID (with PAYPAL_CLIENT_SECRET and PAYPAL_WEBHOOK_ID) is required unless devMode: the fake payment rail is dev-only");
    return new Rails([new FakeRail({ webhookSecret: opts.fakeWebhookSecret })], "fake");
  }
  const clientSecret = env.PAYPAL_CLIENT_SECRET;
  const webhookId = env.PAYPAL_WEBHOOK_ID;
  if (!clientSecret || !webhookId) throw new Error("PAYPAL_CLIENT_SECRET and PAYPAL_WEBHOOK_ID are required when PAYPAL_CLIENT_ID is set");
  const penv = (env.PAYPAL_ENV ?? "sandbox") as PayPalEnv;
  if (penv !== "sandbox" && penv !== "live") throw new Error("PAYPAL_ENV must be sandbox or live");
  const paypal = new PayPalRail({ clientId, clientSecret, webhookId, env: penv, returnUrl: env.PAYPAL_RETURN_URL, cancelUrl: env.PAYPAL_CANCEL_URL });
  if (opts.allowFake && opts.dual) return new Rails([paypal, new FakeRail({ webhookSecret: opts.fakeWebhookSecret })], "paypal");
  return new Rails([paypal], "paypal");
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
