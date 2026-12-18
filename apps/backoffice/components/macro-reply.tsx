"use client"
import { useState } from "react"
import { ActionForm, type ActionResult } from "./action-form"

export type Macro = { id: string; title: Record<string, string>; body: Record<string, string> }

/** Reply box with a macro picker (EN/FA canned replies fill the draft; staff edit before sending). */
export function MacroReply({
  action,
  issueId,
  idempotencyKey,
  macros,
  labels,
}: {
  action: (prev: ActionResult, fd: FormData) => Promise<ActionResult>
  issueId: string
  idempotencyKey: string
  macros: Macro[]
  labels: { macro: string; placeholder: string; internal: string; send: string }
}) {
  const [text, setText] = useState("")
  return (
    <ActionForm action={action} submit={labels.send} className="grid gap-2">
      <input type="hidden" name="id" value={issueId} />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <select aria-label={labels.macro} className="min-h-11 rounded border border-line-200 bg-white px-2 text-sm" value="" onChange={(e) => e.target.value && setText(e.target.value)}>
        <option value="">{labels.macro}</option>
        {macros.flatMap((m) => Object.keys(m.body).map((l) => <option key={`${m.id}-${l}`} value={m.body[l]}>{`${m.title[l] ?? m.id} (${l.toUpperCase()})`}</option>))}
      </select>
      <textarea name="body" required rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={labels.placeholder} className="w-full rounded border border-line-200 bg-white p-2 text-sm" />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="internal" /> {labels.internal}
      </label>
    </ActionForm>
  )
}
