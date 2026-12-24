import Link from "next/link"
import { randomUUID } from "node:crypto"
import type { WalletDto, WalletTransactionDto } from "@snapremote/schemas"
import { Input } from "@snapremote/ui"
import { ActionForm } from "./action-form"
import { issueCredit } from "../app/ops/customers/actions"
import { money } from "../lib/fmt"
import type { When } from "../lib/locale"

type T = Awaited<ReturnType<typeof import("../lib/locale").getT>>["t"]

/** Customer wallet: cash/promo balance, promo expiry, paged transactions and the issue-credit form. */
export function WalletCard({
  t, when, userId, wallets, transactions, page, pageSize, canIssue, isAdmin, orders, issues, currencies,
}: {
  t: T
  when: When
  userId: string
  wallets: WalletDto[]
  transactions: WalletTransactionDto[]
  page: number
  pageSize: number
  canIssue: boolean
  isAdmin: boolean
  orders: { id: string; ref: string }[]
  issues: { id: string; ref: string }[]
  currencies: string[]
}) {
  const field = "h-8 rounded border border-line-200 bg-white px-2 text-sm"
  const href = (p: number) => `/ops/customers/${userId}${p > 0 ? `?wp=${p}` : ""}`
  return (
    <section className="space-y-3" data-testid="wallet-card">
      <h2 className="font-medium">{t("bo.wallet.title")}</h2>
      {wallets.length === 0 && <p className="text-sm text-ink-600">{t("bo.wallet.none")}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        {wallets.map((w) => (
          <div key={w.id} className="rounded-lg border border-line-200 bg-white p-3 text-sm" data-testid={`wallet-${w.currency}`}>
            <div className="text-xs text-ink-600">{t("bo.wallet.total")} ({w.currency})</div>
            <div className="text-lg font-semibold" data-testid="wallet-balance">{money(w.balanceMinor, w.currency)}</div>
            <div data-testid="wallet-cash">{t("bo.wallet.cash")}: {money(w.balanceMinor - w.promoMinor, w.currency)}</div>
            <div data-testid="wallet-promo">
              {t("bo.wallet.promo")}: {money(w.promoMinor, w.currency)}
              {w.nextExpiry && <span className="text-xs text-ink-600"> ({money(w.nextExpiry.amountMinor, w.currency)} {t("bo.wallet.expires", { date: when(w.nextExpiry.expiresAt).slice(0, 10) })})</span>}
            </div>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mb-1 text-sm font-medium">{t("bo.wallet.txs")}</h3>
        {transactions.length === 0 && <p className="text-sm text-ink-600" data-testid="wallet-tx-empty">{t("bo.wallet.txEmpty")}</p>}
        <ul className="space-y-1">
          {transactions.map((x) => (
            <li key={x.id} className="rounded-lg border border-line-200 bg-white p-2 text-sm" data-testid="wallet-tx">
              <span className="font-medium">{t(`bo.wallet.tx.${x.kind}` as "bo.wallet.tx.topup")}</span> · {money(x.amountMinor, x.currency)}
              {x.promoPartMinor > 0 && <span className="text-xs"> ({t("bo.wallet.promo")} {money(x.promoPartMinor, x.currency)})</span>}
              <span className="text-xs text-ink-600"> · {when(x.createdAt)}{x.reason ? ` · ${x.reason}` : ""}</span>
            </li>
          ))}
        </ul>
        <nav className="mt-2 flex gap-2 text-sm">
          {page > 0 && <Link href={href(page - 1)} className="rounded-full border border-line-200 bg-white px-3 py-1" data-testid="wallet-newer">{t("bo.wallet.prev")}</Link>}
          {transactions.length === pageSize && <Link href={href(page + 1)} className="rounded-full border border-line-200 bg-white px-3 py-1" data-testid="wallet-older">{t("bo.wallet.next")}</Link>}
        </nav>
      </div>
      {canIssue ? (
        <div data-testid="wallet-issue">
          <h3 className="mb-1 text-sm font-medium">{t("bo.wallet.issue")}</h3>
          <ActionForm action={issueCredit} submit={t("bo.wallet.submit")}>
            <input type="hidden" name="userId" value={userId} />
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <label className="grid gap-1 text-xs">{t("bo.wallet.amount")}<Input name="amount" inputMode="decimal" placeholder="5.00" required pattern="\d+(\.\d+)?" className="h-8 w-24" /></label>
            <label className="grid gap-1 text-xs">{t("bo.wallet.currency")}
              <select name="currency" className={field}>{currencies.map((c) => <option key={c} value={c}>{c}</option>)}</select>
            </label>
            <label className="grid gap-1 text-xs">{t("bo.wallet.reason")}<Input name="reason" required minLength={3} maxLength={500} className="h-8 w-56 max-w-full" /></label>
            <label className="grid gap-1 text-xs">{t("bo.wallet.order")}
              <select name="orderId" className={field}><option value="">{t("bo.wallet.noLink")}</option>{orders.map((o) => <option key={o.id} value={o.id}>{o.ref}</option>)}</select>
            </label>
            <label className="grid gap-1 text-xs">{t("bo.wallet.care")}
              <select name="careIssueId" className={field}><option value="">{t("bo.wallet.noLink")}</option>{issues.map((o) => <option key={o.id} value={o.id}>{o.ref}</option>)}</select>
            </label>
            {isAdmin && (
              <>
                <label className="grid gap-1 text-xs">{t("bo.wallet.kind")}
                  <select name="kind" className={field}><option value="care">{t("bo.wallet.kind.care")}</option><option value="promo">{t("bo.wallet.kind.promo")}</option></select>
                </label>
                <label className="grid gap-1 text-xs">{t("bo.wallet.expiresAt")}<Input name="expiresAt" type="date" className="h-8 w-40" /></label>
              </>
            )}
          </ActionForm>
        </div>
      ) : (
        <p className="text-xs text-ink-600">{t("bo.wallet.readonly")}</p>
      )}
    </section>
  )
}
