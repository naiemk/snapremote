"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import type { CartDto, PolicyKind, PolicyVersionDto, QuoteDto, WalletDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api, type SubRule } from "../../lib/api"
import { GROUP_LINKS, acceptBody, outstandingGroups, type AcceptGroup } from "../../lib/compliance"
import { formatMinor, freeDeliveryHint, thresholdPercent } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { SUB_RULES } from "./cart-view"
import { errorText, field } from "./styles"

export const PENDING_ORDER_KEY = "sr-pending-order"

export function CheckoutView({ locale }: { locale: Locale }) {
  return (
    <AuthGate locale={locale}>
      <Checkout locale={locale} />
    </AuthGate>
  )
}

function Checkout({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const router = useRouter()
  const [quote, setQuote] = useState<QuoteDto | null>(null)
  const [cart, setCart] = useState<CartDto | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [fakeOrder, setFakeOrder] = useState<string | null>(null)
  const [wallet, setWallet] = useState<WalletDto | null>(null)
  const [useWallet, setUseWallet] = useState(false)
  const [rails, setRails] = useState<string[] | null>(null)
  const [policies, setPolicies] = useState<PolicyVersionDto[]>([])
  const [outstanding, setOutstanding] = useState<PolicyKind[]>([])
  const [ticked, setTicked] = useState<Partial<Record<AcceptGroup, boolean>>>({})
  const key = useRef<{ quoteId: string; value: string } | null>(null)

  const load = useCallback(async () => {
    setErr(null)
    try {
      const [q, c] = await Promise.all([api.quote(), api.getCart()])
      setQuote(q); setCart(c)
    } catch (e) {
      setQuote(null)
      setErr(e instanceof ApiFail && e.code === "pin_required" ? t("buy.co.pinRequired") : e instanceof ApiFail && e.status < 500 && e.message ? e.message : t("buy.co.error"))
    }
  }, [])
  useEffect(() => { void load() }, [load])
  // A failure here is not fatal: the API still enforces acceptance at checkout and its message is shown.
  const loadPolicies = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([api.listPolicies(), api.myPolicies()])
      setPolicies(p.policies); setOutstanding(m.outstanding)
    } catch { setPolicies([]); setOutstanding([]) }
  }, [])
  useEffect(() => { void loadPolicies() }, [loadPolicies])
  const groups = outstandingGroups(policies, outstanding)
  const needsAccept = groups.some((g) => !ticked[g])
  const country = cart?.deliveries.find((d) => d.countryCode)?.countryCode ?? undefined
  useEffect(() => { if (cart) api.paymentRails(country).then((r) => setRails(r.rails), () => setRails(null)) }, [cart, country])
  useEffect(() => { api.getWallet().then((r) => setWallet(r.wallets.find((w) => w.currency === quote?.currency && w.balanceMinor > 0) ?? null), () => setWallet(null)) }, [quote?.currency])

  const rules = new Set(cart?.deliveries.map((d) => d.substitutionRule))
  const currentRule: SubRule | "" = rules.size === 1 ? ([...rules][0] as SubRule) : ""

  async function setRule(rule: SubRule) {
    if (!cart) return
    setBusy(true)
    try {
      for (const d of cart.deliveries) await api.updateDelivery(d.id, { substitutionRule: rule })
      await load()
    } catch { setErr(t("buy.co.error")) } finally { setBusy(false) }
  }

  async function pay(rail?: "crypto") {
    if (!quote) return
    setBusy(true); setErr(null)
    // One idempotency key per attempt on this quote: a double tap or network retry replays the same order.
    if (key.current?.quoteId !== quote.quoteId) key.current = { quoteId: quote.quoteId, value: crypto.randomUUID() }
    try {
      if (groups.length > 0) {
        try { await api.acceptPolicies(acceptBody(policies, outstanding)) } catch { setErr(t("compliance.accept.error")); return }
        setOutstanding([])
      }
      let r = await api.createOrder({ quoteId: quote.quoteId, idempotencyKey: key.current.value, ...(rail ? { rail } : {}) })
      if (r.order.complianceHold) { router.push(`/orders/${r.order.id}`); return }
      if (useWallet && wallet) {
        // Wallet first (same key on a retry replays); whatever is left goes through the normal rail on a fresh intent.
        const w = await api.payWithWallet(r.order.id, `${key.current.value}:wallet`)
        if (w.orderState === "paid" || w.remainingMinor === 0) { router.push(`/orders/${r.order.id}?placed=1`); return }
        r = { ...r, payment: (await api.payOrder(r.order.id, rail)).payment }
      }
      if (r.payment.rail === "fake") { setFakeOrder(r.order.id); return }
      if (r.payment.approvalUrl) {
        sessionStorage.setItem(PENDING_ORDER_KEY, r.order.id)
        location.href = r.payment.approvalUrl
        return
      }
      await finish(r.order.id)
    } catch (e) {
      if (e instanceof ApiFail && e.status < 500) key.current = null
      if (e instanceof ApiFail && (e.code === "attestation_required" || e.code === "policies_required")) void loadPolicies()
      setErr(e instanceof ApiFail && e.code === "pin_required" ? t("buy.co.pinRequired") : e instanceof ApiFail && e.status < 500 && e.message ? e.message : t("buy.co.payError"))
    } finally { setBusy(false) }
  }

  async function finish(orderId: string) {
    const r = await api.capture(orderId)
    router.push(`/orders/${orderId}?placed=${r.pending ? "pending" : "1"}`)
  }

  async function approveFake() {
    if (!fakeOrder) return
    setBusy(true); setErr(null)
    try { await finish(fakeOrder) } catch { setErr(t("buy.co.payError")) } finally { setBusy(false) }
  }

  if (!quote) {
    return err ? (
      <div className="space-y-3">
        <p className={errorText} role="alert">{err}</p>
        <Button asChild variant="outline" className="h-11"><Link href="/cart">{t("nav.cart")}</Link></Button>
      </div>
    ) : <p className="text-sm text-ink-600">{t("common.loading")}</p>
  }
  const money = (n: number) => formatMinor(n, quote.currency, locale)
  return (
    <div className="space-y-4" data-testid="checkout">
      {quote.deliveries.map((d) => {
        const hint = freeDeliveryHint(d.amountToFreeDeliveryMinor, d.freeDelivery)
        return (
          <Card key={d.cartDeliveryId}>
            <CardContent className="space-y-2 py-4">
              <h2 className="font-semibold">{t("buy.co.for", { name: d.recipientName, date: d.deliveryDate })}</h2>
              <dl className="space-y-1 text-sm">
                <Row label={t("buy.co.subtotal")} value={money(d.subtotalMinor)} />
                <Row label={t("buy.co.fee")} value={d.freeDelivery ? t("buy.co.free") : money(d.deliveryFeeMinor)} />
              </dl>
              {hint.kind !== "none" && (
                <div className="space-y-1" data-testid="threshold">
                  <div className="h-2 overflow-hidden rounded-full bg-surface-100" aria-hidden>
                    <div className="h-full rounded-full bg-brand-600" style={{ width: `${hint.kind === "free" ? 100 : thresholdPercent(d.subtotalMinor, hint.amountMinor)}%` }} />
                  </div>
                  <p className="text-xs text-brand-700">{hint.kind === "free" ? t("buy.co.freeNow") : t("buy.co.away", { amount: money(hint.amountMinor) })}</p>
                </div>
              )}
            </CardContent>
          </Card>
        )
      })}
      <Card>
        <CardContent className="space-y-2 py-4">
          <label className="block text-sm font-medium">
            {t("buy.sub.title")}
            <select className={`${field} mt-1 font-normal`} value={currentRule} disabled={busy} onChange={(e) => void setRule(e.target.value as SubRule)} data-testid="sub-rule">
              {currentRule === "" && <option value="" disabled>-</option>}
              {SUB_RULES.map((r) => <option key={r} value={r}>{t(`buy.sub.${r}` as MessageKey)}</option>)}
            </select>
          </label>
          <p className="text-xs text-ink-600">{t("buy.sub.note")}</p>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-2 py-4">
          <dl className="space-y-1 text-sm">
            <Row label={t("buy.co.subtotal")} value={money(quote.subtotalMinor)} />
            <Row label={t("buy.co.fee")} value={quote.deliveryFeeMinor === 0 ? t("buy.co.free") : money(quote.deliveryFeeMinor)} />
            <div className="flex justify-between border-t border-line-200 pt-2 text-base font-semibold" data-testid="quote-total"><dt>{t("buy.co.total")}</dt><dd>{money(quote.totalMinor)}</dd></div>
          </dl>
          <p className="text-xs text-ink-600">{t("buy.co.currency", { currency: quote.currency })}</p>
          <p className="text-xs text-ink-600">{t("buy.co.honest1")}</p>
          <p className="text-xs text-ink-600">{t("buy.co.honest2")}</p>
          <p className="text-xs text-ink-600">{t("buy.cart.windowNote")}</p>
          {quote.terms.length > 0 && (
            <details className="text-xs text-ink-600">
              <summary className="cursor-pointer font-medium">{t("buy.co.terms")}</summary>
              <ul className="mt-1 list-disc space-y-1 ps-4">{quote.terms.map((x) => <li key={x}>{x}</li>)}</ul>
            </details>
          )}
          <p className="text-xs"><Link href="/policies/refunds" className="underline">{t("nav.refunds")}</Link></p>
        </CardContent>
      </Card>
      {wallet && !fakeOrder && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-5" checked={useWallet} onChange={(e) => setUseWallet(e.target.checked)} data-testid="use-wallet" />
          {t("buy.wallet.use", { amount: money(wallet.balanceMinor) })}
        </label>
      )}
      {groups.length > 0 && !fakeOrder && (
        <Card>
          <CardContent className="space-y-2 py-4" data-testid="policy-accept">
            <h2 className="font-semibold">{t("compliance.checkout.title")}</h2>
            <p className="text-xs text-ink-600">{t("compliance.checkout.intro")}</p>
            {groups.map((g) => (
              <div key={g} className="space-y-1">
                <label className="flex min-h-11 items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={!!ticked[g]} disabled={busy} onChange={(e) => setTicked((x) => ({ ...x, [g]: e.target.checked }))} data-testid={`accept-${g}`} />
                  <span>{t(g === "terms" ? "compliance.accept.terms" : g === "refunds" ? "compliance.accept.refunds" : "compliance.accept.attestation")}</span>
                </label>
                {GROUP_LINKS[g].length > 0 && (
                  <p className="ps-7 text-xs">
                    {GROUP_LINKS[g].map((l, i) => (
                      <span key={l.kind}>{i > 0 && " · "}<Link href={l.href} target="_blank" className="underline">{t(l.kind === "terms" ? "nav.terms" : l.kind === "privacy" ? "nav.privacy" : "nav.refunds")}</Link></span>
                    ))}
                  </p>
                )}
              </div>
            ))}
            {needsAccept && <p className="text-xs text-ink-600">{t("compliance.accept.needed")}</p>}
          </CardContent>
        </Card>
      )}
      {err && <p className={errorText} role="alert">{err}</p>}
      {fakeOrder ? (
        <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-xs text-amber-900">{t("buy.co.fakeNote")}</p>
          <Button className="h-12 w-full" disabled={busy} onClick={approveFake} data-testid="fake-approve">{t("buy.co.fakeApprove")}</Button>
        </div>
      ) : (
        <div className="sticky bottom-16 md:bottom-4">
          <div className="space-y-2">
            {(rails === null || rails.some((r) => r === "paypal" || r === "fake")) && (
              <Button className="h-12 w-full shadow" disabled={busy || needsAccept || quote.deliveries.length === 0} onClick={() => pay()} data-testid="pay">
                {busy ? t("buy.co.paying") : t("buy.co.pay", { amount: money(quote.totalMinor) })}
              </Button>
            )}
            {rails?.includes("crypto") && (
              <Button variant="outline" className="h-12 w-full bg-white shadow" disabled={busy || needsAccept || quote.deliveries.length === 0} onClick={() => pay("crypto")} data-testid="pay-crypto">
                {t("buy.co.payCrypto")}
              </Button>
            )}
            {rails !== null && rails.length === 0 && <p className="text-sm text-ink-600">{t("buy.co.railsNone")}</p>}
          </div>
        </div>
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between"><dt className="text-ink-600">{label}</dt><dd>{value}</dd></div>
}
