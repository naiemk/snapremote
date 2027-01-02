import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { ApiFail } from "./api"
import { formatMinor } from "./money"

/** API error codes the shop has a translated message for (keys are `err.<code>`). Anything else gets the generic message. */
const KNOWN = new Set([
  "order_limit_exceeded", "period_limit_exceeded", "recipient_limit_exceeded", "limit_unconfigured", "live_mode_closed", "restricted_item",
  "pin_required", "phone_required", "delivery_incomplete", "invalid_delivery_date", "invalid_window", "window_required", "outside_service_area", "delivery_pricing_unconfigured",
  "item_unavailable", "package_unavailable", "currency_mismatch", "cart_incomplete", "cart_empty", "cart_changed", "country_mismatch", "country_disabled",
  "not_found", "validation_error", "unauthorized", "forbidden", "rate_limited", "quote_expired", "quote_consumed", "price_changed",
  "attestation_required", "policies_required", "policy_version_changed", "payment_declined", "rail_unavailable", "rail_error", "order_not_payable", "order_on_hold",
  "insufficient_funds", "idempotency_conflict", "email_taken", "receipt_email_required", "buyer_name_required", "account_required", "two_factor_required",
  "internal_error", "db_unavailable",
])

const LIMIT_CODES = new Set(["order_limit_exceeded", "period_limit_exceeded", "recipient_limit_exceeded"])

/** Map an API/client error to a buyer-facing, translated message. Never shows the raw server text. */
export function errorMessage(e: unknown, locale: Locale, fallbackKey: MessageKey = "err.generic"): string {
  const t = createT(locale)
  if (!(e instanceof ApiFail)) return t(e instanceof TypeError ? "err.network" : fallbackKey)
  if (e.status === 429) return t("err.rate_limited")
  if (LIMIT_CODES.has(e.code)) {
    const d = (e.details ?? {}) as { limitMinor?: number | string; currency?: string }
    const minor = Number(d.limitMinor)
    if (d.currency && Number.isFinite(minor)) return t(`err.${e.code}` as MessageKey, { amount: formatMinor(minor, d.currency, locale) })
    return t("err.generic")
  }
  if (KNOWN.has(e.code)) return t(`err.${e.code}` as MessageKey)
  return t(e.status >= 500 ? "err.internal_error" : fallbackKey)
}
