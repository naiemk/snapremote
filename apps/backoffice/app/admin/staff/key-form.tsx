"use client"
import { useState, useTransition, type ReactNode } from "react"
import { Button } from "@snapremote/ui"
import type { ActionResult } from "../../../components/action-form"

/** Create-key form: sends one Idempotency-Key per render and shows the secret once in a box; it is dropped from state on dismiss. */
export function KeyForm({
  action,
  idempotencyKey,
  submit,
  reveal,
  children,
}: {
  action: (prev: ActionResult, fd: FormData) => Promise<ActionResult>
  idempotencyKey: string
  submit: string
  reveal: { title: string; warning: string; dismiss: string }
  children?: ReactNode
}) {
  const [secret, setSecret] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  return (
    <>
      <form
        className="flex flex-wrap items-end gap-2"
        action={(fd) =>
          start(async () => {
            const r = await action(null, fd)
            setError(r?.error ?? null)
            setSecret(r?.error ? null : (r?.message ?? null))
          })
        }
      >
        <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
        {children}
        <Button type="submit" size="sm" disabled={pending}>{submit}</Button>
        {error && <p role="alert" className="basis-full text-sm text-red-600">{error}</p>}
      </form>
      {secret && (
        <div role="alert" className="mt-3 rounded border border-amber-400 bg-amber-50 p-3 text-sm">
          <p className="font-medium">{reveal.title}</p>
          <p className="text-amber-900">{reveal.warning}</p>
          <code className="mt-2 block break-all rounded bg-white p-2 text-xs" dir="ltr">{secret}</code>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setSecret(null)}>{reveal.dismiss}</Button>
        </div>
      )}
    </>
  )
}
