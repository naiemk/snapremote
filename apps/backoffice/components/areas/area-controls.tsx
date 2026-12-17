"use client"

import { useState, useTransition } from "react"
import { Input, Switch } from "@snapremote/ui"
import { setAreaActive, setAreaCutoff } from "../../app/admin/areas/actions"

export function ActiveSwitch({ id, active, label }: { id: string; active: boolean; label: string }) {
  const [on, setOn] = useState(active)
  const [pending, start] = useTransition()
  return <Switch aria-label={label} checked={on} disabled={pending} onCheckedChange={(v) => { setOn(v); start(() => setAreaActive(id, v)) }} />
}

export function CutoffInput({ id, value, label }: { id: string; value: string; label: string }) {
  const [v, setV] = useState(value)
  const [pending, start] = useTransition()
  return <Input aria-label={label} dir="ltr" className="h-8 w-24" value={v} disabled={pending} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== value) start(() => setAreaCutoff(id, v)) }} />
}
