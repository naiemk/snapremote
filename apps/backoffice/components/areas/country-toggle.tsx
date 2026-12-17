"use client"

import { useState, useTransition } from "react"
import { Button, Input } from "@snapremote/ui"
import { setCountryEnabled } from "../../app/admin/settings/actions"

type Labels = { reason: string; enable: string; disable: string; enabled: string; disabled: string }

export function CountryToggle({ code, name, enabled, labels }: { code: string; name: string; enabled: boolean; labels: Labels }) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const go = () => start(async () => {
    try { await setCountryEnabled(code, !enabled, reason); setReason(""); setError(null) } catch (e) { setError(e instanceof Error ? e.message : "error") }
  })
  return (
    <li className="flex flex-wrap items-center gap-2 border-b border-line-200 py-3">
      <span className="min-w-32 font-medium">{name} ({code})</span>
      <span className={enabled ? "text-sm text-green-700" : "text-sm text-red-600"}>{enabled ? labels.enabled : labels.disabled}</span>
      <Input aria-label={`${labels.reason} ${code}`} className="h-8 min-w-40 flex-1" placeholder={labels.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
      <Button size="sm" variant={enabled ? "outline" : "default"} disabled={pending || reason.trim().length < 3} onClick={go}>{enabled ? labels.disable : labels.enable}</Button>
      {error && <span role="alert" className="w-full text-xs text-red-600">{error}</span>}
    </li>
  )
}
