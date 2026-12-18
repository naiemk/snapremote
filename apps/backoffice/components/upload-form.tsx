"use client"
import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@snapremote/ui"

/** Posts a file form to the host's /upload route handler (not a server action, so no global body limit). */
export function UploadForm({ submit, children, action = "/upload" }: { submit: string; children: ReactNode; action?: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState<{ error?: string; message?: string } | null>(null)
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        try {
          const r = await fetch(action, { method: "POST", body: new FormData(e.currentTarget) })
          const j = (await r.json().catch(() => ({}))) as { error?: string; message?: string }
          setRes(r.ok ? { message: j.message ?? "OK" } : { error: j.error ?? `Error ${r.status}` })
          if (r.ok) router.refresh()
        } catch {
          setRes({ error: "Network error" })
        } finally {
          setBusy(false)
        }
      }}
    >
      {children}
      <Button type="submit" size="sm" disabled={busy}>{submit}</Button>
      {res?.error && <p role="alert" className="basis-full text-sm text-red-600">{res.error}</p>}
      {res?.message && <p role="status" className="basis-full text-sm text-green-700">{res.message}</p>}
    </form>
  )
}
