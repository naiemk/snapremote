import { FakeRail } from "./fake.js";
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
  has(name: string): name is RailName {
    return this.map.has(name as RailName);
  }
  get(name: string): PaymentRail {
    const r = this.map.get(name as RailName);
    if (!r) throw new Error(`payment rail ${name} is not configured`);
    return r;
  }
}

/** PayPal when PAYPAL_CLIENT_ID is set, otherwise the fake rail. The fake rail is for dev and tests only. */
export function railsFromEnv(env: NodeJS.ProcessEnv = process.env): Rails {
  const clientId = env.PAYPAL_CLIENT_ID;
  if (!clientId) return new Rails([new FakeRail()], "fake");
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
  return (current ??= railsFromEnv());
}
