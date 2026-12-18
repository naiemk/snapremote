import Link from "next/link"
import { getT } from "../../../lib/locale"
import { requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { when } from "../../../lib/fmt"

type Row = { id: string; name: string | null; email: string; createdAt: string }

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireScope("customers:read")
  const { t } = await getT()
  const q = ((await searchParams).q ?? "").trim()
  const { customers } = q.length >= 2 ? await apiJson<{ customers: Row[] }>("GET", `/v1/ops/customers?${new URLSearchParams({ q, limit: "50" })}`) : { customers: [] as Row[] }
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.care.customers")}</h1>
      <form method="get" className="flex gap-2 text-sm">
        <input name="q" defaultValue={q} placeholder={t("bo.care.search")} minLength={2} className="min-h-11 w-full max-w-sm rounded border border-line-200 bg-white px-2" />
        <button className="min-h-11 rounded bg-brand-600 px-3 text-white">{t("bo.ops.filter")}</button>
      </form>
      {q.length >= 2 && customers.length === 0 && <p className="text-sm text-ink-600">{t("bo.care.noCustomers")}</p>}
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {customers.map((c) => (
          <li key={c.id}>
            <Link href={`/ops/customers/${c.id}`} className="block rounded-lg border border-line-200 bg-white p-3 hover:bg-surface-100">
              <div className="font-medium">{c.name ?? c.email}</div>
              <div className="text-xs text-ink-600">{c.email} · {when(c.createdAt)}</div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
