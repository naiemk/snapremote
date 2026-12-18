"use client"
import { useActionState } from "react"
import { Button, Card, CardContent, CardHeader, CardTitle, Input } from "@snapremote/ui"
import { signIn, startEnroll, verifyCode } from "./actions"

const wrap = (title: string, children: React.ReactNode) => (
  <Card>
    <CardHeader>
      <CardTitle>{title}</CardTitle>
    </CardHeader>
    <CardContent>{children}</CardContent>
  </Card>
)
const Err = ({ text }: { text?: string }) => (text ? <p role="alert" className="text-sm text-red-600">{text}</p> : null)

export function SignInForm({ l }: { l: Record<"title" | "email" | "password" | "submit" | "hint" | "invalid" | "rate", string> }) {
  const [s, act, pending] = useActionState(signIn, null)
  return wrap(
    l.title,
    <form action={act} className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span>{l.email}</span>
        <Input name="email" type="email" autoComplete="username" required />
      </label>
      <label className="block space-y-1 text-sm">
        <span>{l.password}</span>
        <Input name="password" type="password" autoComplete="current-password" required />
      </label>
      <Err text={s?.error === "rate" ? l.rate : s?.error ? l.invalid : undefined} />
      <Button type="submit" className="w-full" disabled={pending}>{l.submit}</Button>
      <p className="text-xs text-ink-600">{l.hint}</p>
    </form>,
  )
}

export function CodeForm({ l }: { l: Record<"title" | "label" | "submit" | "hint" | "error" | "rate", string> }) {
  const [s, act, pending] = useActionState(verifyCode, null)
  return wrap(
    l.title,
    <form action={act} className="space-y-3">
      <label className="block space-y-1 text-sm">
        <span>{l.label}</span>
        <Input name="code" inputMode="numeric" autoComplete="one-time-code" autoFocus required />
      </label>
      <Err text={s?.error === "rate" ? l.rate : s?.error ? l.error : undefined} />
      <Button type="submit" className="w-full" disabled={pending}>{l.submit}</Button>
      <p className="text-xs text-ink-600">{l.hint}</p>
    </form>,
  )
}

export function EnrollForm({ l }: { l: Record<"title" | "intro" | "password" | "start" | "secret" | "open" | "backup" | "backupHint" | "code" | "verify" | "invalid" | "badCode" | "rate", string> }) {
  const [s, start, p1] = useActionState(startEnroll, null)
  const [v, verify, p2] = useActionState(verifyCode, null)
  if (!s?.secret) {
    return wrap(
      l.title,
      <form action={start} className="space-y-3">
        <p className="text-sm text-ink-600">{l.intro}</p>
        <Input name="password" type="password" autoComplete="current-password" placeholder={l.password} required />
        <Err text={s?.error ? l.invalid : undefined} />
        <Button type="submit" className="w-full" disabled={p1}>{l.start}</Button>
      </form>,
    )
  }
  return wrap(
    l.title,
    <form action={verify} className="space-y-3">
      <p className="text-sm">{l.secret}</p>
      <code data-testid="totp-secret" className="block break-all rounded bg-surface-50 p-2 text-sm">{s.secret}</code>
      <a href={s.uri} className="text-sm text-brand-700 underline">{l.open}</a>
      <p className="text-sm font-medium">{l.backup}</p>
      <p className="text-xs text-ink-600">{l.backupHint}</p>
      <code className="block rounded bg-surface-50 p-2 text-xs">{s.backup?.join("  ")}</code>
      <label className="block space-y-1 text-sm">
        <span>{l.code}</span>
        <Input name="code" inputMode="numeric" autoComplete="one-time-code" required />
      </label>
      <Err text={v?.error === "rate" ? l.rate : v?.error ? l.badCode : undefined} />
      <Button type="submit" className="w-full" disabled={p2}>{l.verify}</Button>
    </form>,
  )
}
