"use client"
import { useActionState, type ReactNode } from "react"
import { Button } from "@snapremote/ui"

export type ActionResult = { error?: string; message?: string } | null

/** A form bound to a server action; shows the action's error or confirmation inline. */
export function ActionForm({
  action,
  submit,
  children,
  className,
  variant,
  confirm,
}: {
  action: (prev: ActionResult, fd: FormData) => Promise<ActionResult>
  submit: string
  children?: ReactNode
  className?: string
  variant?: "default" | "outline" | "destructive"
  confirm?: string
}) {
  const [s, act, pending] = useActionState(action, null)
  return (
    <form
      action={act}
      className={className ?? "flex flex-wrap items-end gap-2"}
      onSubmit={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault()
      }}
    >
      {children}
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {submit}
      </Button>
      {s?.error && <p role="alert" className="basis-full text-sm text-red-600">{s.error}</p>}
      {s?.message && <p role="status" className="basis-full break-all text-sm text-green-700">{s.message}</p>}
    </form>
  )
}
