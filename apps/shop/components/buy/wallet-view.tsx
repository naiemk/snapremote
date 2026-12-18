"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { WalletDto, WalletTransactionDto } from "@snapremote/schemas"
import { createT, type Locale, type MessageKey } from "@snapremote/i18n"
import { Button, Card, CardContent } from "@snapremote/ui"
import { api } from "../../lib/api"
import { formatMinor } from "../../lib/money"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export function WalletView({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale}><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [wallets, setWallets] = useState<WalletDto[] | null>(null)
  const [txs, setTxs] = useState<WalletTransactionDto[]>([])
  const [amount, setAmount] = useState("20")
  const [pending, setPending] = useState<{ id: string; url: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  // One key per attempt: a double tap replays the same top-up instead of creating two.
  const key = useRef<string | null>(null)
  const load = useCallback(async () => {
    try {
      const [w, h] = await Promise.all([api.getWallet(), api.listWalletTransactions()])
      setWallets(w.wallets); setTxs(h.transactions)
    } catch { setErr(true) }
  }, [])
  useEffect(() => { void load() }, [load])
  const currency = wallets?.[0]?.currency ?? "USD"

  async function topup() {
    setBusy(true); setErr(false)
    try {
      key.current ??= crypto.randomUUID()
      const r = await api.startWalletTopup({ amountMinor: Math.round(Number(amount) * 100), currency, idempotencyKey: key.current })
      if (r.approvalUrl && r.topup.rail !== "fake") { location.href = r.approvalUrl; return }
      setPending({ id: r.topup.id, url: null })
    } catch { setErr(true); key.current = null } finally { setBusy(false) }
  }
  async function approve() {
    if (!pending) return
    setBusy(true); setErr(false)
    try { await api.captureWalletTopup(pending.id); setPending(null); key.current = null; await load() } catch { setErr(true) } finally { setBusy(false) }
  }
  const when = (d: string) => new Intl.DateTimeFormat(locale === "fa" ? "fa-IR" : locale, { dateStyle: "medium" }).format(new Date(d))

  return (
    <div className="mx-auto w-full max-w-md space-y-3 p-4" data-testid="wallet">
      <h1 className="text-xl font-semibold">{t("buy.wallet.title")}</h1>
      {err && <p className={errorText} role="alert">{t("buy.wallet.error")}</p>}
      {(wallets?.length ? wallets : [null]).map((w) => (
        <Card key={w?.id ?? "empty"}>
          <CardContent className="space-y-1 py-4 text-sm">
            <p className="text-ink-600">{t("buy.wallet.balance")}</p>
            <p className="text-2xl font-semibold" data-testid="wallet-balance">{formatMinor(w?.balanceMinor ?? 0, w?.currency ?? currency, locale)}</p>
            {w && w.promoMinor > 0 && <p className="text-ink-600">{formatMinor(w.promoMinor, w.currency, locale)} {t("buy.wallet.promo")}{w.nextExpiry ? ` · ${when(w.nextExpiry.expiresAt)}` : ""}</p>}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardContent className="space-y-2 py-4 text-sm">
          <label className="block font-medium" htmlFor="wallet-amount">{t("buy.wallet.topup")}</label>
          <input id="wallet-amount" className={field} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); key.current = null }} aria-label={t("buy.wallet.amount")} />
          {pending ? (
            <div className="space-y-2 rounded-2xl border border-amber-300 bg-amber-50 p-3">
              <Button className="h-12 w-full" disabled={busy} onClick={approve} data-testid="wallet-approve">{t("buy.wallet.approve")}</Button>
            </div>
          ) : (
            <Button className="h-12 w-full" disabled={busy || !(Number(amount) > 0)} onClick={topup} data-testid="wallet-topup">{t("buy.wallet.topupGo")}</Button>
          )}
        </CardContent>
      </Card>
      <h2 className="font-semibold">{t("buy.wallet.history")}</h2>
      {wallets && txs.length === 0 && <p className={okText}>{t("buy.wallet.none")}</p>}
      <ul className="space-y-2">
        {txs.map((x) => (
          <li key={x.id} className="flex items-center justify-between gap-2 rounded-xl border border-line-200 p-3 text-sm" data-testid="wallet-tx">
            <span>{t(`buy.wallet.kind.${x.kind}` as MessageKey)}<span className="block text-xs text-ink-600">{when(x.createdAt)}</span></span>
            <span className="font-semibold" dir="ltr">{x.amountMinor > 0 ? "+" : ""}{formatMinor(x.amountMinor, x.currency, locale)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
