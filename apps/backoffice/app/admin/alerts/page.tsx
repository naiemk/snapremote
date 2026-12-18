import { randomUUID } from "node:crypto"
import { Card, CardContent, Input } from "@snapremote/ui"
import type { AlertThresholds } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { saveThresholds } from "./actions"

export const dynamic = "force-dynamic"
const FIELDS = ["orderStuckMinutes", "refundStuckMinutes", "orphanPaymentMinutes", "careOpenHours", "trialBalanceToleranceMinor"] as const

/** [min, max] as enforced by alertThresholdsSchema. */
const LIMITS: Record<(typeof FIELDS)[number], [number, number]> = {
  orderStuckMinutes: [1, 1440],
  refundStuckMinutes: [1, 1440],
  orphanPaymentMinutes: [1, 1440],
  careOpenHours: [1, 168],
  trialBalanceToleranceMinor: [0, 100],
}

export default async function Page() {
  const staff = await requireScope("alerts:read")
  const { t } = await getT()
  const { thresholds } = await apiJson<{ thresholds: AlertThresholds }>("GET", "/v1/admin/alerts/thresholds")
  const write = can(staff, "alerts:admin")
  const fields = (disabled: boolean) =>
    FIELDS.map((f) => (
      <label key={f} className="block text-sm">
        <span className="block">{t(`bo.alerts.th.${f}`)}</span>
        <Input name={f} type="number" min={LIMITS[f][0]} max={LIMITS[f][1]} defaultValue={thresholds[f]} disabled={disabled} className="h-9 w-48" />
      </label>
    ))
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t("bo.alerts.thresholds")}</h1>
      <p className="text-xs text-ink-600">{t("bo.alerts.th.note")}</p>
      {!write && <p className="text-sm text-ink-600">{t("bo.alerts.th.readonly")}</p>}
      <Card>
        <CardContent className="py-4">
          {write ? (
            <ActionForm action={saveThresholds} submit={t("bo.alerts.th.save")} className="space-y-3">
              <input type="hidden" name="idempotencyKey" value={randomUUID()} />
              {fields(false)}
            </ActionForm>
          ) : (
            <div className="space-y-3">{fields(true)}</div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
