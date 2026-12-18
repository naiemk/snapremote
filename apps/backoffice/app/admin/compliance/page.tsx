import { randomUUID } from "node:crypto"
import { Badge, Card, CardContent, Input } from "@snapremote/ui"
import type { ComplianceSettings, LiveModeDto, ScreeningHitDto } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { resolveHit, saveLimits, setGate } from "./actions"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("compliance:read")
  const { t } = await getT()
  const [{ hits }, settings, gate] = await Promise.all([
    apiJson<{ hits: ScreeningHitDto[] }>("GET", "/v1/admin/compliance/screening?status=open"),
    apiJson<ComplianceSettings>("GET", "/v1/admin/compliance/settings"),
    can(staff, "payments:read") ? apiJson<LiveModeDto>("GET", "/v1/admin/payments/live-mode") : Promise.resolve(null),
  ])
  const review = can(staff, "compliance:review")
  const admin = can(staff, "compliance:admin")
  const gateAdmin = can(staff, "payments:admin")
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t("bo.compliance.title")}</h1>
      <p className="text-xs text-ink-600">{t("bo.compliance.hint")}</p>

      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.hits")}</h2>
        {hits.length === 0 && <p className="text-sm text-ink-600">{t("bo.compliance.noHits")}</p>}
        {hits.map((h) => (
          <Card key={h.id}>
            <CardContent className="space-y-2 py-4 text-sm" data-testid="hit-row">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{h.subjectType}</Badge>
                <span>{t("bo.compliance.subject")}: <b dir="auto">{h.subjectName}</b></span>
                <span>{t("bo.compliance.matched")}: <b dir="auto">{h.matchedName}</b> ({h.listName})</span>
                <span>{t("bo.compliance.score")}: {h.score}</span>
                <span className="text-xs text-ink-600">{t("bo.compliance.order")}: {h.orderRef ?? h.orderId}</span>
              </div>
              {review && (["cleared", "confirmed"] as const).map((d) => (
                <ActionForm key={d} action={resolveHit} submit={t(d === "cleared" ? "bo.compliance.markCleared" : "bo.compliance.markConfirmed")} variant={d === "confirmed" ? "destructive" : "outline"}>
                  <input type="hidden" name="id" value={h.id} />
                  <input type="hidden" name="decision" value={d} />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  <Input name="note" required minLength={3} placeholder={t("bo.compliance.note")} aria-label={t("bo.compliance.note")} />
                </ActionForm>
              ))}
            </CardContent>
          </Card>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.limits")}</h2>
        <p className="text-xs text-ink-600">{t("bo.compliance.minorHint")}</p>
        {admin ? (
          <ActionForm action={saveLimits} submit={t("bo.compliance.save")} className="flex flex-col gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="requireAttestation" defaultChecked={settings.requireAttestation} />{t("bo.compliance.requireAttestation")}</label>
            <label>{t("bo.compliance.perOrder")}<Input name="perOrder" inputMode="numeric" defaultValue={settings.perOrderMinor.USD ?? ""} /></label>
            <label>{t("bo.compliance.perBuyer")}<Input name="perBuyer" inputMode="numeric" defaultValue={settings.perBuyerPeriodMinor.USD ?? ""} /></label>
            <label>{t("bo.compliance.perRecipient")}<Input name="perRecipient" inputMode="numeric" defaultValue={settings.perRecipientPeriodMinor.USD ?? ""} /></label>
            <label>{t("bo.compliance.periodDays")}<Input name="periodDays" inputMode="numeric" defaultValue={settings.periodDays} /></label>
            <label>{t("bo.compliance.reason")}<Input name="reason" required minLength={3} /></label>
          </ActionForm>
        ) : (
          <pre className="text-xs" dir="ltr">{JSON.stringify(settings, null, 2)}</pre>
        )}
      </section>

      {gate && (
        <section className="space-y-2">
          <h2 className="font-semibold">{t("bo.compliance.gate")}</h2>
          <p className="text-xs text-ink-600">{t("bo.compliance.gateHint")}</p>
          <Badge variant="outline">{t(gate.liveMode ? "bo.compliance.gateOpen" : "bo.compliance.gateClosed")}</Badge>
          {gateAdmin ? (
            <ActionForm action={setGate} submit={t(gate.liveMode ? "bo.compliance.closeGate" : "bo.compliance.openGate")} className="flex flex-col gap-2 text-sm">
              <input type="hidden" name="open" value={gate.liveMode ? "0" : "1"} />
              <label className="flex items-center gap-2"><input type="checkbox" name="counselOpinion" defaultChecked={gate.checklist.counselOpinion} />{t("bo.compliance.counsel")}</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="processorAccount" defaultChecked={gate.checklist.processorAccount} />{t("bo.compliance.processor")}</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="trademarkCheck" defaultChecked={gate.checklist.trademarkCheck} />{t("bo.compliance.trademark")}</label>
              <label className="flex items-center gap-2"><input type="checkbox" name="fulfillerTerms" defaultChecked={gate.checklist.fulfillerTerms} />{t("bo.compliance.fulfiller")}</label>
              <label>{t("bo.compliance.reason")}<Input name="reason" required minLength={3} /></label>
            </ActionForm>
          ) : (
            <p className="text-xs text-ink-600">{t("bo.compliance.gateNoAccess")}</p>
          )}
        </section>
      )}
    </div>
  )
}
