import { z } from "zod";
import { currencySchema } from "./commerce.js";
import { defineRoute } from "./index.js";

const iso = z.string().datetime();
const minor = z.number().int();

export const CRYPTO_INVOICE_STATES = ["open", "paid", "underpaid", "overpaid", "expired"] as const;

export const paymentRailsInfoSchema = z.object({
  country: z.string().nullable(),
  /** Rails a buyer may use now, after the card kill switch. */
  rails: z.array(z.string()),
  cardRailsHidden: z.boolean(),
  cryptoAssets: z.array(z.enum(["USDC", "USDT"])),
});
export type PaymentRailsInfo = z.infer<typeof paymentRailsInfoSchema>;

/** Rails offered at checkout for a country (public: the shop reads it before sign-in too). */
export const getPaymentRailsRoute = defineRoute({
  name: "get_payment_rails",
  method: "GET",
  path: "/v1/payment-rails",
  input: z.object({ country: z.string().length(2).optional() }),
  output: paymentRailsInfoSchema,
  scope: "public",
});

export const railSettingsSchema = z.object({
  countries: z.record(z.string(), z.array(z.string())),
  defaults: z.array(z.string()),
  cardKillSwitch: z.object({ enabled: z.boolean(), reason: z.string().nullable(), at: iso.nullable(), by: z.string().nullable() }),
});

export const getPaymentRailSettingsRoute = defineRoute({
  name: "get_payment_rail_settings",
  method: "GET",
  path: "/v1/admin/payment-rails",
  input: z.object({}),
  output: railSettingsSchema,
  scope: "payments:read",
});

/** Card rail kill switch: human admins only (payments:admin), audited with a reason. Crypto and wallet stay on. */
export const setCardRailKillSwitchRoute = defineRoute({
  name: "set_card_rail_kill_switch",
  method: "PUT",
  path: "/v1/admin/payment-rails/card-kill-switch",
  input: z.object({ enabled: z.boolean(), reason: z.string().trim().min(3).max(500) }),
  output: railSettingsSchema,
  scope: "payments:admin",
});

export const setCountryRailsRoute = defineRoute({
  name: "set_country_payment_rails",
  method: "PUT",
  path: "/v1/admin/payment-rails/countries/:code",
  input: z.object({
    code: z.string().length(2),
    rails: z.array(z.enum(["paypal", "crypto", "wallet"])).max(3),
    reason: z.string().trim().min(3).max(500),
  }),
  output: railSettingsSchema,
  scope: "payments:admin",
});

export const cryptoInvoiceSchema = z.object({
  id: z.string().uuid(),
  providerId: z.string(),
  orderId: z.string().uuid().nullable(),
  topupId: z.string().uuid().nullable(),
  state: z.enum(CRYPTO_INVOICE_STATES),
  currency: currencySchema,
  amountMinor: minor,
  receivedMinor: minor,
  asset: z.enum(["USDC", "USDT"]),
  assetAmount: z.string(),
  network: z.string(),
  address: z.string(),
  hostedUrl: z.string(),
  expiresAt: iso,
  anomaly: z.string().nullable(),
  /** True when the built-in fake chain is active: the page may show "simulate payment". */
  simulatable: z.boolean(),
});
export type CryptoInvoiceDto = z.infer<typeof cryptoInvoiceSchema>;

/** The hosted invoice page's data. Reads the provider too, so a missed webhook still settles. */
export const getCryptoInvoiceRoute = defineRoute({
  name: "get_crypto_invoice",
  method: "GET",
  path: "/v1/crypto-invoices/:providerId",
  input: z.object({ providerId: z.string().min(3).max(120) }),
  output: cryptoInvoiceSchema,
  scope: "self",
});

export const SIMULATE_SCENARIOS = ["exact", "under", "over", "late", "expire"] as const;
/** Dev only: answers 404 unless the fake chain provider is active. Never an MCP tool. */
export const simulateCryptoPaymentRoute = defineRoute({
  name: "simulate_crypto_payment",
  method: "POST",
  path: "/v1/crypto-invoices/:providerId/simulate",
  input: z.object({ providerId: z.string().min(3).max(120), scenario: z.enum(SIMULATE_SCENARIOS) }),
  output: cryptoInvoiceSchema,
  scope: "self",
});
