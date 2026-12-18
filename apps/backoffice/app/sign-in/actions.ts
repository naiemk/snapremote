"use server"
import { redirect } from "next/navigation"
import { cookies, headers } from "next/headers"
import { apiCall } from "../../lib/session"

export type FormState = { error?: string; secret?: string; uri?: string; backup?: string[] } | null

/** Step 1: email + password. A 2FA-enabled account gets twoFactorRedirect and continues at /sign-in/code. */
export async function signIn(_: FormState, fd: FormData): Promise<FormState> {
  const res = await apiCall("POST", "/v1/auth/sign-in/email", { email: String(fd.get("email") ?? ""), password: String(fd.get("password") ?? "") })
  if (!res.ok) return { error: res.status === 429 ? "rate" : "invalid" }
  const body = (await res.json().catch(() => ({}))) as { twoFactorRedirect?: boolean }
  redirect(body.twoFactorRedirect ? "/sign-in/code" : "/sign-in/enroll")
}

/** Step 2: TOTP (or a backup code) completes the session. */
export async function verifyCode(_: FormState, fd: FormData): Promise<FormState> {
  const code = String(fd.get("code") ?? "").replace(/\s/g, "")
  const backup = code.length > 6 && /[-a-z]/i.test(code)
  const res = await apiCall("POST", backup ? "/v1/auth/two-factor/verify-backup-code" : "/v1/auth/two-factor/verify-totp", { code })
  if (!res.ok) return { error: res.status === 429 ? "rate" : "code" }
  // A server-action redirect is rendered without the middleware's host rewrite, so "/" would show the
  // area chooser on admin./ops. hosts; go to the host's area explicitly.
  const host = ((await headers()).get("host") ?? "").toLowerCase()
  redirect(host.startsWith("admin.") ? "/admin" : host.startsWith("ops.") ? "/ops" : "/")
}

/** First sign-in: password confirms, the API returns the TOTP secret and backup codes. */
export async function startEnroll(_: FormState, fd: FormData): Promise<FormState> {
  const res = await apiCall("POST", "/v1/auth/two-factor/enable", { password: String(fd.get("password") ?? "") })
  if (!res.ok) return { error: "invalid" }
  const b = (await res.json()) as { totpURI: string; backupCodes: string[] }
  const secret = new URL(b.totpURI).searchParams.get("secret") ?? ""
  return { secret, uri: b.totpURI, backup: b.backupCodes }
}

export async function signOut() {
  await apiCall("POST", "/v1/auth/sign-out")
  const jar = await cookies()
  for (const c of jar.getAll()) if (c.name.includes("better-auth")) jar.delete(c.name)
  redirect("/sign-in")
}
