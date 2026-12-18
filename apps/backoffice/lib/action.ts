import "server-only"
import { ApiError } from "./session"
import type { ActionResult } from "../components/action-form"

/** Run an API mutation and map failures to an inline message (never throw to the error boundary). */
export async function run(fn: () => Promise<string | void>): Promise<ActionResult> {
  try {
    const message = await fn()
    return { message: message ?? "OK" }
  } catch (e) {
    if (e instanceof ApiError) return { error: `${e.message}${e.code ? ` (${e.code})` : ""}` }
    throw e
  }
}

/** A form field as a safe URL path segment. */
export const enc = (fd: FormData, k: string) => encodeURIComponent(String(fd.get(k) ?? "").trim())
