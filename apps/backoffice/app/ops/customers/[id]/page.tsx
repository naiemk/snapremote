import Link from "next/link"
import type { Customer360, WalletDto, WalletTransactionDto } from "@snapremote/schemas"
import { getT } from "../../../../lib/locale"
import { can, requireScope } from "../../../../lib/auth"
import { apiJson } from "../../../../lib/session"
import { money } from "../../../../lib/fmt"
import { WalletCard } from "../../../../components/wallet-card"

const WALLET_PAGE = 10

export const dynamic = "force-dynamic"

export default async function Customer({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ wp?: string }> }) {
  const staff = await requireScope("customers:read")
  const { t, when } = await getT()
  const { id } = await params
  const wp = Math.max(0, Number.parseInt((await searchParams).wp ?? "0", 10) || 0)
  const c = await apiJson<Customer360>("GET", `/v1/ops/customers/${encodeURIComponent(id)}`)
  const w = await apiJson<{ wallets: WalletDto[]; transactions: WalletTransactionDto[] }>("GET", `/v1/ops/customers/${encodeURIComponent(id)}/wallet?limit=${WALLET_PAGE}&offset=${wp * WALLET_PAGE}`)
  const currencies = [...new Set([...w.wallets.map((x) => x.currency), ...c.orders.map((o) => o.currency)])]
  const stat = (label: string, v: string | number) => (
    <div className="rounded-lg border border-line-200 bg-white p-3"><div className="text-xs text-ink-600">{label}</div><div className="text-lg font-semibold">{v}</div></div>
  )
  return (
    <div className="space-y-4">
      <Link href="/ops/customers" className="text-sm text-brand-600">&larr; {t("bo.care.customers")}</Link>
      <h1 className="text-xl font-semibold">{c.customer.name ?? c.customer.email}</h1>
      <p className="text-sm text-ink-600">{c.customer.email} · {c.customer.locale.toUpperCase()} · {when(c.customer.createdAt)}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stat(t("bo.care.stat.orders"), c.stats.orderCount)}
        {c.stats.totals.map((x) => (
          <div key={x.currency} className="contents" data-testid={`totals-${x.currency}`}>
            {stat(`${t("bo.care.stat.lifetime")} (${x.currency})`, money(x.lifetimeMinor, x.currency))}
            {stat(`${t("bo.care.stat.refunded")} (${x.currency})`, money(x.refundedMinor, x.currency))}
          </div>
        ))}
        {stat(t("bo.care.stat.openIssues"), c.stats.openIssues)}
      </div>
      <WalletCard t={t} when={when} userId={id} wallets={w.wallets} transactions={w.transactions} page={wp} pageSize={WALLET_PAGE} canIssue={can(staff, "care:refund")} isAdmin={staff.roles.includes("admin")} orders={c.orders} issues={c.issues} currencies={currencies.length ? currencies : ["USD"]} />
      <section>
        <h2 className="mb-1 font-medium">{t("bo.care.ordersList")}</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {c.orders.map((o) => (
            <li key={o.id}><Link href={`/ops/orders/${o.id}`} className="block rounded-lg border border-line-200 bg-white p-3 text-sm"><span className="font-medium">{o.ref}</span> · {money(o.totalMinor, o.currency)} · {t(`bo.ops.order.${o.state}`)}</Link></li>
          ))}
        </ul>
      </section>
      <section>
        <h2 className="mb-1 font-medium">{t("bo.care.recipients")}</h2>
        <p className="text-sm">{c.recipients.map((r) => `${r.name} (${r.countryCode})`).join(", ") || "-"}</p>
      </section>
      <section>
        <h2 className="mb-1 font-medium">{t("bo.care.issues")}</h2>
        {c.issues.length === 0 && <p className="text-sm text-ink-600">{t("bo.care.empty")}</p>}
        <ul className="grid gap-2 sm:grid-cols-2">
          {c.issues.map((i) => (
            <li key={i.id}><Link href={`/ops/care/${i.id}`} className="block rounded-lg border border-line-200 bg-white p-3 text-sm"><span className="font-medium">{i.ref}</span> · {t(`bo.care.status.${i.status}`)} · {t(`bo.care.cat.${i.category}`)}<div className="line-clamp-1 text-xs text-ink-600">{i.subject}</div></Link></li>
          ))}
        </ul>
      </section>
    </div>
  )
}
