import type { NotificationPreference, NotificationPreferences, ReviewDto, ReviewPromptDto, MyReferralDto, WalletDto, WalletTransactionDto, SubscriptionDto, BuyerCareIssue, CareIssue, CartDto, OrderDto, QuoteDto, RecipientDto, ServiceCheck, PolicyKind, PolicyVersionDto, AccountProfile, AccountExport, DeletionRequestDto, CityDto } from "@snapremote/schemas"
import type { DeliveryCountry } from "@snapremote/schemas/addresses"

import { unsubscribeBrowser } from "./push"

/** Buyer API client (browser). Same-origin `/v1/*` is proxied to the API at runtime (see app/v1/[...path]/route.ts). */
export class ApiFail extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message)
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  if (!res.ok) {
    const err = data as { code?: string; detail?: string; title?: string; issues?: unknown; details?: unknown }
    throw new ApiFail(res.status, err.code ?? "error", err.detail ?? err.title ?? res.statusText, err.details ?? err.issues)
  }
  return data as T
}

export type PinInput = { lat?: number; lng?: number; pinAccuracyM?: number }
export type AddressPayload = { countryCode: string; fields: Record<string, string> } & PinInput

export type SubRule = "best_match" | "contact_me" | "refund"
export type OrderSummary = Omit<OrderDto, "deliveries" | "events">
export type Tracking = { recipientFirstName: string; status: "preparing" | "on_the_way" | "delivered" | "delayed" | "cancelled"; deliveryDate: string; deliveredAt: string | null }
export type DeliveryEdit = { recipientId?: string; addressId?: string; deliveryDate?: string; asap?: boolean; windowId?: string | null; giftMessage?: string | null; giftCard?: "classic" | "floral" | "minimal" | "festive" | null; hidePrices?: boolean; substitutionRule?: SubRule }

export type SearchResult = { products: import("./catalog").CatalogProduct[]; total: number; suggestions: string[] }

/** The form has one free-text contact box: an email goes to `email`, an E.164 number to `whatsapp`, anything else goes to `contact` (erased with the other contact fields). */
function splitContact(b: { text: string; details?: string; contact?: string; country: string; locale: string }) {
  const c = b.contact?.trim() ?? ""
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c) ? c : undefined
  const whatsapp = !email && /^\+[1-9]\d{6,14}$/.test(c.replace(/[\s-]/g, "")) ? c.replace(/[\s-]/g, "") : undefined
  const contact = c && !email && !whatsapp ? c.slice(0, 200) : undefined
  return { productName: b.text, details: b.details?.slice(0, 1000) || undefined, email, whatsapp, contact, country: b.country, locale: b.locale, source: "search" as const }
}

export const api = {
  searchProducts: (q: string, country: string, locale: string, limit = 24, region?: string) =>
    call<SearchResult>("GET", `/v1/catalog/search?${new URLSearchParams({ q, country, locale, limit: String(limit), ...(region ? { region } : {}) })}`),
  popularSearches: (country: string) => call<{ queries: string[] }>("GET", `/v1/catalog/search/popular?${new URLSearchParams({ country })}`),
  requestProduct: (b: { text: string; details?: string; contact?: string; country: string; locale: string }) =>
    call<{ id: string }>("POST", "/v1/product-requests", { ...splitContact(b), idempotencyKey: crypto.randomUUID() }),
  pushConfig: () => call<{ enabled: boolean; publicKey: string | null }>("GET", "/v1/notifications/push/config"),
  subscribePush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) =>
    call<{ id: string; subscriptions: number }>("POST", "/v1/notifications/push/subscriptions", { ...sub, userAgent: navigator.userAgent.slice(0, 300), idempotencyKey: crypto.randomUUID() }),
  unsubscribePush: (endpoint: string) => call<{ removed: boolean; subscriptions: number }>("POST", "/v1/notifications/push/unsubscribe", { endpoint, idempotencyKey: crypto.randomUUID() }),
  getNotificationPrefs: () => call<NotificationPreferences>("GET", "/v1/notifications/preferences"),
  updateNotificationPrefs: (preferences: NotificationPreference[]) => call<NotificationPreferences>("PUT", "/v1/notifications/preferences", { preferences, idempotencyKey: crypto.randomUUID() }),
  /** Better Auth session, or null when signed out. */
  session: () => call<{ user: { id: string; email: string; isAnonymous?: boolean | null } } | null>("GET", "/v1/auth/get-session"),
  /** Starts a guest (anonymous) buyer session; rate-limited per IP. */
  /** Start a guest session only when there is no session at all (first cart action). */
  ensureGuest: async (): Promise<void> => { const s = await api.session(); if (!s?.user) await api.signInAnonymous() },
  signInAnonymous: () => call<unknown>("POST", "/v1/auth/sign-in/anonymous", {}),
  sendOtp: (email: string) => call<unknown>("POST", "/v1/auth/email-otp/send-verification-otp", { email, type: "sign-in" }),
  verifyOtp: (email: string, otp: string) => call<unknown>("POST", "/v1/auth/sign-in/email-otp", { email, otp }),
  /** Which optional buyer sign-in methods the API enabled. */
  authConfig: () => call<{ google: boolean }>("GET", "/v1/auth-config"),
  /** Better Auth social sign-in; resolves to the provider URL the browser must navigate to. */
  signInGoogle: (callbackURL: string) => call<{ url?: string }>("POST", "/v1/auth/sign-in/social", { provider: "google", callbackURL, errorCallbackURL: callbackURL }),
  /** Drops this browser's push subscription (and the server row, while the session still exists) before ending the session, so a shared browser does not keep the previous account's endpoint. */
  signOut: async () => {
    try {
      const endpoint = await unsubscribeBrowser()
      if (endpoint) await api.unsubscribePush(endpoint)
    } catch { /* best effort: sign-out must still happen */ }
    return call<unknown>("POST", "/v1/auth/sign-out", {})
  },
  getCart: () => call<CartDto>("GET", "/v1/cart"),
  setCartCountry: (countryCode: DeliveryCountry, region?: string) => call<CartDto>("PUT", "/v1/cart/country", { countryCode, region }),
  addDelivery: (b: { countryCode?: DeliveryCountry; region?: string; recipientId?: string; addressId?: string; deliveryDate?: string; asap?: boolean; windowId?: string | null; giftMessage?: string | null; substitutionRule?: SubRule }) => call<CartDto>("POST", "/v1/cart/deliveries", b),
  updateDelivery: (id: string, b: DeliveryEdit) => call<CartDto>("PATCH", `/v1/cart/deliveries/${id}`, b),
  removeDelivery: (id: string) => call<CartDto>("DELETE", `/v1/cart/deliveries/${id}`),
  addItem: (deliveryId: string, b: { variantId: string; qty: number }) => call<CartDto>("POST", `/v1/cart/deliveries/${deliveryId}/items`, b),
  updateItem: (id: string, b: { qty?: number; note?: string | null }) => call<CartDto>("PATCH", `/v1/cart/items/${id}`, b),
  addCartPackage: (deliveryId: string, packagePlanId: string, region?: string) => call<CartDto>("PUT", `/v1/cart/deliveries/${deliveryId}/package`, { packagePlanId, region }),
  removeCartPackage: (deliveryId: string) => call<CartDto>("DELETE", `/v1/cart/deliveries/${deliveryId}/package`),
  removeItem: (id: string) => call<CartDto>("DELETE", `/v1/cart/items/${id}`),
  listPolicies: () => call<{ policies: PolicyVersionDto[] }>("GET", "/v1/policies"),
  myPolicies: () => call<{ accepted: { kind: PolicyKind; version: string; acceptedAt: string }[]; outstanding: PolicyKind[] }>("GET", "/v1/policies/mine"),
  /** Acceptance is naturally idempotent (one row per user, kind and version), so no key is needed. */
  acceptPolicies: (b: { kinds: PolicyKind[]; versions?: Partial<Record<PolicyKind, string>> }) => call<{ accepted: unknown[] }>("POST", "/v1/policies/accept", b),
  quote: () => call<QuoteDto>("POST", "/v1/checkout/quote", {}),
  createOrder: (b: { quoteId: string; idempotencyKey: string; receiptEmail?: string; buyerName?: string; rail?: "fake" | "paypal" }) =>
    call<{ order: OrderDto; payment: { intentId: string; rail: string; state: string; amountMinor: number; approvalUrl: string | null }; replayed: boolean }>("POST", "/v1/orders", b),
  payOrder: (id: string) => call<{ order: OrderDto; payment: { intentId: string; rail: string; state: string; amountMinor: number; approvalUrl: string | null } }>("POST", `/v1/orders/${id}/pay`, { idempotencyKey: `pay-${id}-${crypto.randomUUID()}` }),
  claimGuestOrders: (token: string) => call<{ claimed: number }>("POST", "/v1/account/claim-guest-orders", { token }),
  capture: (id: string) => call<{ order: OrderDto; pending: boolean }>("POST", `/v1/orders/${id}/capture`, {}),
  createIssue: (b: { orderId: string; deliveryId?: string; orderItemId?: string; category: string; message: string; attachments: string[] }) =>
    call<{ issue: BuyerCareIssue; replayed: boolean }>("POST", "/v1/care/issues", { ...b, idempotencyKey: crypto.randomUUID() }),
  createSubscription: (b: { recipientId: string; addressId: string; windowId?: string; cadence: "weekly" | "biweekly" | "monthly"; firstDeliveryDate: string; items: { variantId: string; qty: number }[]; giftMessage?: string; substitutionRule?: SubRule }, idempotencyKey: string) =>
    call<{ subscription: SubscriptionDto; replayed: boolean }>("POST", "/v1/subscriptions", { ...b, idempotencyKey }),
  paymentRails: (country?: string) => call<{ rails: string[]; cardRailsHidden: boolean }>("GET", `/v1/payment-rails${country ? `?country=${country}` : ""}`),
  createReview: (b: { deliveryId: string; rating: number; comment?: string; recipientFeedback?: string; idempotencyKey: string }) => call<{ review: ReviewDto; replayed: boolean }>("POST", "/v1/reviews", b),
  listMyReviews: () => call<{ reviews: ReviewDto[]; pending: ReviewPromptDto[] }>("GET", "/v1/reviews/mine"),
  getMyReferral: () => call<MyReferralDto>("GET", "/v1/referral"),
  claimReferral: (b: { code: string; idempotencyKey: string }) => call<{ referralId: string; state: string; replayed: boolean }>("POST", "/v1/referral/claim", b),
  getWallet: () => call<{ wallets: WalletDto[] }>("GET", "/v1/wallet"),
  listWalletTransactions: () => call<{ transactions: WalletTransactionDto[] }>("GET", "/v1/wallet/transactions"),
  startWalletTopup: (b: { amountMinor: number; currency: string; idempotencyKey: string }) => call<{ topup: { id: string; rail: string }; approvalUrl: string | null }>("POST", "/v1/wallet/topups", b),
  captureWalletTopup: (id: string) => call<unknown>("POST", `/v1/wallet/topups/${id}/capture`, {}),
  payWithWallet: (id: string, idempotencyKey: string) => call<{ orderState: string; remainingMinor: number }>("POST", `/v1/orders/${id}/pay-with-wallet`, { idempotencyKey }),
  listSubscriptions: () => call<{ subscriptions: SubscriptionDto[] }>("GET", "/v1/subscriptions"),
  skipSubscription: (id: string, idempotencyKey: string) => call<{ subscription: SubscriptionDto }>("POST", `/v1/subscriptions/${id}/skip`, { idempotencyKey }),
  pauseSubscription: (id: string) => call<SubscriptionDto>("POST", `/v1/subscriptions/${id}/pause`, {}),
  resumeSubscription: (id: string) => call<SubscriptionDto>("POST", `/v1/subscriptions/${id}/resume`, {}),
  cancelSubscription: (id: string) => call<SubscriptionDto>("POST", `/v1/subscriptions/${id}/cancel`, {}),
  updateSubscriptionItems: (id: string, items: { variantId: string; qty: number }[]) => call<SubscriptionDto>("PATCH", `/v1/subscriptions/${id}`, { items }),
  listIssues: () => call<{ issues: CareIssue[] }>("GET", "/v1/care/issues"),
  getIssue: (id: string) => call<BuyerCareIssue>("GET", `/v1/care/issues/${id}`),
  replyIssue: (id: string, message: string) => call<BuyerCareIssue>("POST", `/v1/care/issues/${id}/messages`, { message, idempotencyKey: crypto.randomUUID() }),
  listOrders: () => call<{ orders: OrderSummary[] }>("GET", "/v1/orders"),
  getOrder: (id: string) => call<OrderDto>("GET", `/v1/orders/${id}`),
  cancelOrder: (id: string) => call<{ order: OrderDto; refundedMinor: number }>("POST", `/v1/orders/${id}/cancel`, { reason: "buyer cancelled" }),
  trackingLink: (deliveryId: string) => call<{ token: string; path: string }>("POST", `/v1/deliveries/${deliveryId}/tracking-link`, {}),
  tracking: (token: string) => call<Tracking>("GET", `/v1/tracking/${encodeURIComponent(token)}`),
  listRecipients: () => call<{ recipients: RecipientDto[]; unavailableCount: number }>("GET", "/v1/recipients"),
  getRecipient: (id: string) => call<RecipientDto>("GET", `/v1/recipients/${id}`),
  createRecipient: (b: { name: string; phone: string; countryCode: string }) => call<RecipientDto>("POST", "/v1/recipients", b),
  updateRecipient: (id: string, b: { name?: string; phone?: string }) => call<RecipientDto>("PATCH", `/v1/recipients/${id}`, b),
  deleteRecipient: (id: string) => call<unknown>("DELETE", `/v1/recipients/${id}`),
  createAddress: (rid: string, b: AddressPayload) => call<{ id: string }>("POST", `/v1/recipients/${rid}/addresses`, b),
  updateAddress: (id: string, b: Partial<AddressPayload>) => call<{ id: string }>("PATCH", `/v1/addresses/${id}`, b),
  deleteAddress: (id: string) => call<unknown>("DELETE", `/v1/addresses/${id}`),
  listCities: (countryCode: DeliveryCountry) => call<{ cities: CityDto[] }>("GET", `/v1/cities?countryCode=${countryCode}`),
  geoSearch: (country: DeliveryCountry, city: string, q: string) =>
    call<{ point: { lat: number; lng: number } | null }>("GET", `/v1/geo/search?country=${country}&city=${encodeURIComponent(city)}&q=${encodeURIComponent(q)}`),
  serviceArea: (id: string) => call<ServiceCheck>("GET", `/v1/addresses/${id}/service-area`),
  getAccount: () => call<AccountProfile>("GET", "/v1/account"),
  updateAccount: (b: { name?: string; locale?: "en" | "sv" | "fa" | "tr"; phone?: string | null; marketingConsent?: boolean }) => call<AccountProfile>("PATCH", "/v1/account", b),
  exportAccount: () => call<AccountExport>("GET", "/v1/account/export"),
  requestDeletion: (confirmEmail: string) => call<DeletionRequestDto>("POST", "/v1/account/deletion-request", { confirmEmail }),
  confirmLink: (id: string) => call<{ token: string; path: string; expiresAt: string }>("POST", `/v1/addresses/${id}/confirm-link`),
  getConfirm: (token: string) => call<{ recipientName: string; countryCode: string; fields: Record<string, string>; lat: number | null; lng: number | null; mapPin: "none" | "recommended" | "required"; expiresAt: string }>("POST", "/v1/confirm/lookup", { token }),
  submitConfirm: (token: string, b: { fields?: Record<string, string> } & PinInput) => call<{ confirmed: true }>("POST", "/v1/confirm", { ...b, token }),
}

