import Link from "next/link"
import { Badge, Input } from "@snapremote/ui"
import { minorToMajor, type ComplianceSettings, type LiveModeDto, type ScreeningHitDto } from "@snapremote/schemas"
import { getT } from "../../../lib/locale"
import { can, requireScope } from "../../../lib/auth"
import { apiJson } from "../../../lib/session"
import { ActionForm } from "../../../components/action-form"
import { saveLimits, setGate } from "./actions"

export const dynamic = "force-dynamic"

export default async function Page() {
  const staff = await requireScope("compliance:read")
  const { t } = await getT()
  const [{ hits }, settings, gate] = await Promise.all([
    apiJson<{ hits: ScreeningHitDto[] }>("GET", "/v1/admin/compliance/screening?status=open"),
    apiJson<ComplianceSettings>("GET", "/v1/admin/compliance/settings"),
    can(staff, "payments:read") ? apiJson<LiveModeDto>("GET", "/v1/admin/payments/live-mode") : Promise.resolve(null),
  ])
  const admin = can(staff, "compliance:admin")
  const gateAdmin = can(staff, "payments:admin")
  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">{t("bo.compliance.title")}</h1>
      <p className="text-xs text-ink-600">{t("bo.compliance.hint")}</p>

      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.hits")}</h2>
        <p className="text-sm">{hits.length} {t("bo.compliance.hitCount")} · <Link href="/admin/compliance/screening" className="underline">{t("bo.compliance.queueLink")}</Link></p>
        <p className="text-sm"><Link href="/admin/compliance/sanctions" className="underline">{t("bo.compliance.sanctions")}</Link></p>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">{t("bo.compliance.limits")}</h2>
        <p className="text-xs text-ink-600">{t("bo.compliance.minorHint")}</p>
        {admin ? (
          <ActionForm action={saveLimits} submit={t("bo.compliance.save")} className="flex flex-col gap-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" name="requireAttestation" defaultChecked={settings.requireAttestation} />{t("bo.compliance.requireAttestation")}</label>
            <label>{t("bo.compliance.perOrder", { currency: "USD" })}<Input name="perOrder" inputMode="decimal" defaultValue={minorToMajor(settings.perOrderMinor.USD)} /></label>
            <label>{t("bo.compliance.perOrder", { currency: "EUR" })}<Input name="perOrderEUR" inputMode="decimal" defaultValue={minorToMajor(settings.perOrderMinor.EUR)} /></label>
            <label>{t("bo.compliance.perBuyer", { currency: "USD" })}<Input name="perBuyer" inputMode="decimal" defaultValue={minorToMajor(settings.perBuyerPeriodMinor.USD)} /></label>
            <label>{t("bo.compliance.perBuyer", { currency: "EUR" })}<Input name="perBuyerEUR" inputMode="decimal" defaultValue={minorToMajor(settings.perBuyerPeriodMinor.EUR)} /></label>
            <label>{t("bo.compliance.perRecipient", { currency: "USD" })}<Input name="perRecipient" inputMode="decimal" defaultValue={minorToMajor(settings.perRecipientPeriodMinor.USD)} /></label>
            <label>{t("bo.compliance.perRecipient", { currency: "EUR" })}<Input name="perRecipientEUR" inputMode="decimal" defaultValue={minorToMajor(settings.perRecipientPeriodMinor.EUR)} /></label>
            <label>{t("bo.compliance.periodDays")}<Input name="periodDays" inputMode="decimal" defaultValue={settings.periodDays} /></label>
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
