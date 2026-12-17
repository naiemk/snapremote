import Link from "next/link"
import { getT } from "../../../lib/locale"
import { apiFetch, type OutboxItem } from "../../../lib/api"
import { resend } from "./actions"
import { NOTIFICATION_TEMPLATES } from "@snapremote/schemas"

type SP = { status?: string; template?: string; to?: string }

export default async function Page({ searchParams }: { searchParams: Promise<SP> }) {
  const { t } = await getT()
  const sp = await searchParams
  const qs = new URLSearchParams()
  for (const k of ["status", "template", "to"] as const) if (sp[k]) qs.set(k, sp[k])
  let data: { items: OutboxItem[]; total: number } | null = null
  try {
    data = await apiFetch(`/v1/ops/notifications?${qs}`)
  } catch {
    data = null
  }
  const cell = "px-3 py-2 text-start align-top"
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.ntf.title")}</h1>
      <form className="flex flex-wrap items-end gap-3 text-sm" method="get">
        <label className="grid gap-1">
          {t("bo.ntf.filter.status")}
          <select name="status" defaultValue={sp.status ?? ""} className="rounded border border-line-200 bg-white px-2 py-1">
            <option value="">{t("bo.ntf.filter.all")}</option>
            {["pending", "sent", "failed"].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("bo.ntf.filter.template")}
          <select name="template" defaultValue={sp.template ?? ""} className="rounded border border-line-200 bg-white px-2 py-1">
            <option value="">{t("bo.ntf.filter.all")}</option>
            {NOTIFICATION_TEMPLATES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1">
          {t("bo.ntf.filter.to")}
          <input name="to" defaultValue={sp.to ?? ""} className="rounded border border-line-200 bg-white px-2 py-1" />
        </label>
        <button className="rounded bg-brand-600 px-3 py-1.5 text-white">{t("bo.ntf.filter.apply")}</button>
      </form>
      {!data ? (
        <p className="text-sm text-red-700">{t("bo.ntf.error")}</p>
      ) : data.items.length === 0 ? (
        <p className="text-sm text-ink-600">{t("bo.ntf.empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line-200 bg-white">
          <table className="w-full text-sm">
            <thead className="border-b border-line-200 bg-surface-50 text-ink-600">
              <tr>
                <th className={cell}>{t("bo.ntf.col.created")}</th>
                <th className={cell}>{t("bo.ntf.col.template")}</th>
                <th className={cell}>{t("bo.ntf.col.to")}</th>
                <th className={cell}>{t("bo.ntf.col.status")}</th>
                <th className={cell}>{t("bo.ntf.col.attempts")}</th>
                <th className={cell}>{t("bo.ntf.col.error")}</th>
                <th className={cell} />
              </tr>
            </thead>
            <tbody>
              {data.items.map((n) => (
                <tr key={n.id} className="border-b border-line-200 last:border-0">
                  <td className={cell}>{n.createdAt.slice(0, 16).replace("T", " ")}</td>
                  <td className={cell}>
                    <Link className="underline" href={`/ops/notifications/preview?template=${n.template}&locale=${n.locale}`}>{n.template}</Link> ({n.locale})
                  </td>
                  <td className={cell} dir="ltr">{n.toAddress}</td>
                  <td className={cell}>{n.status}</td>
                  <td className={cell}>{n.attempts}</td>
                  <td className={cell}>{n.lastError}</td>
                  <td className={cell}>
                    <form action={resend}>
                      <input type="hidden" name="id" value={n.id} />
                      <button className="rounded border border-line-200 px-2 py-1">{t("bo.ntf.resend")}</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-sm">
        <Link className="underline" href="/ops/notifications/preview">{t("bo.ntf.previews")}</Link>
      </p>
    </div>
  )
}
