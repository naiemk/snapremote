import Link from "next/link"
import { randomUUID } from "node:crypto"
import { ALERT_STATUSES, type Alert, type AlertEngineStatus } from "@snapremote/schemas"
import { Input } from "@snapremote/ui"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { when } from "../../../lib/fmt"
import { ActionForm } from "../../../components/action-form"
import { ackAlert, evaluateNow, resolveAlert, snoozeAlert } from "./actions"

export const dynamic = "force-dynamic"
const SEV: Record<string, string> = { critical: "bg-red-100 text-red-800", warn: "bg-amber-100 text-amber-800", info: "bg-blue-100 text-blue-800" }

export default async function Alerts({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const staff = await requireScope("alerts:read")
  const { t } = await getT()
  const sp = await searchParams
  const status = (ALERT_STATUSES as readonly string[]).includes(sp.status ?? "") ? sp.status! : ""
  const qs = new URLSearchParams({ limit: "100" })
  if (status) qs.set("status", status)
  const { alerts, engine } = await apiJson<{ alerts: Alert[]; engine: AlertEngineStatus }>("GET", `/v1/ops/alerts?${qs}`)
  const write = can(staff, "alerts:write")
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t("bo.alerts.title")}</h1>
        {write && (
          <ActionForm action={evaluateNow} submit={t("bo.alerts.evaluate")} variant="outline">
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
          </ActionForm>
        )}
      </div>
      <p className="text-xs text-ink-600" data-testid="alerts-engine">
        {engine.lastRunAt ? t("bo.alerts.engine.lastRun", { when: when(engine.lastRunAt) }) : t("bo.alerts.engine.never")}
      </p>
      {engine.failedRules.length > 0 && (
        <p role="alert" className="rounded border border-red-200 bg-red-50 p-2 text-sm text-red-800" data-testid="alerts-engine-failed">
          {t("bo.alerts.engine.failed", { rules: engine.failedRules.map((f) => f.rule).join(", ") })}
        </p>
      )}
      <nav className="flex flex-wrap gap-2 text-sm">
        {[["", t("bo.alerts.filter.all")], ...ALERT_STATUSES.map((x) => [x, t(`bo.alerts.status.${x}`)])].map(([v, l]) => (
          <Link key={v} href={v ? `/ops/alerts?status=${v}` : "/ops/alerts"} className={`min-h-11 rounded-full border px-3 py-2 ${status === v ? "border-brand-600 bg-brand-50" : "border-line-200 bg-white"}`}>{l}</Link>
        ))}
      </nav>
      {alerts.length === 0 && <p className="text-sm text-ink-600" data-testid="alerts-empty">{t("bo.alerts.empty")}</p>}
      <ul className="space-y-2">
        {alerts.map((a) => (
          <li key={a.id} className="rounded-lg border border-line-200 bg-white p-3" data-testid="alert-row" data-alert-id={a.id}>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded px-2 py-0.5 text-xs ${SEV[a.severity] ?? ""}`}>{t(`bo.alerts.sev.${a.severity}`)}</span>
              <span className="font-medium">{t(`bo.alerts.rule.${a.rule}`)}</span>
              <span className="ms-auto text-xs">{t(`bo.alerts.status.${a.status}`)}</span>
            </div>
            <div className="text-sm">{a.title}</div>
            <div className="text-xs text-ink-600">{t("bo.alerts.seen", { n: a.occurrences })} · {when(a.lastSeenAt)}{a.snoozedUntil ? ` · ${when(a.snoozedUntil)}` : ""}</div>
            {write && a.status !== "resolved" && (
              <div className="mt-2 flex flex-wrap gap-2">
                {a.status === "open" && (
                  <ActionForm action={ackAlert} submit={t("bo.alerts.ack")} variant="outline">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  </ActionForm>
                )}
                {[["60", t("bo.alerts.snooze1h")], ["1440", t("bo.alerts.snooze24h")]].map(([m, l]) => (
                  <ActionForm key={m} action={snoozeAlert} submit={l!} variant="outline">
                    <input type="hidden" name="id" value={a.id} />
                    <input type="hidden" name="minutes" value={m} />
                    <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  </ActionForm>
                ))}
                <ActionForm action={resolveAlert} submit={t("bo.alerts.resolve.fixed")}>
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="resolution" value="fixed" />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  <Input name="note" placeholder={t("bo.alerts.note")} maxLength={500} className="h-8 w-48 max-w-full" />
                </ActionForm>
                <ActionForm action={resolveAlert} submit={t("bo.alerts.wontfix")} variant="outline">
                  <input type="hidden" name="id" value={a.id} />
                  <input type="hidden" name="resolution" value="wont_fix" />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                </ActionForm>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
