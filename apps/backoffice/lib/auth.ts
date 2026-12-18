import "server-only"
import { cache } from "react"
import { redirect } from "next/navigation"
import { ApiError, apiJson } from "./session"

export type Staff = { id: string; email: string | null; roles: string[]; scopes: string[]; type: string }
export type StaffState = { staff: Staff } | { needs2fa: true } | null

/** Resolve the signed-in staff user from the forwarded session (React-cached per request). */
export const staffState = cache(async (): Promise<StaffState> => {
  try {
    const me = await apiJson<Staff>("GET", "/v1/whoami")
    if (me.type === "user" && me.scopes.length === 0) return null
    return { staff: me }
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.code === "two_factor_required") return { needs2fa: true }
      if (e.status === 401 || e.status === 403) return null
    }
    throw e
  }
})

/** For layouts and pages: redirects to sign-in / enrolment as needed. */
export async function requireStaff(): Promise<Staff> {
  const s = await staffState()
  if (!s) redirect("/sign-in")
  if ("needs2fa" in s) redirect("/sign-in/enroll")
  return s.staff
}

export const can = (s: Staff, ...scopes: string[]) => scopes.some((x) => s.scopes.includes(x))

/** Page-level scope gate: staff without the scope get a 403 page rather than failing API calls. */
export async function requireScope(...scopes: string[]): Promise<Staff> {
  const s = await requireStaff()
  if (!can(s, ...scopes)) redirect("/forbidden")
  return s
}
