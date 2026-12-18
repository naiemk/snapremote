import "server-only"

import { apiJson } from "./session"

/** Kept for callers; auth is the staff session (or the DEV_MODE token) resolved in lib/session.ts. */
export function apiConfigured(): boolean {
  return true
}

export async function apiFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  return apiJson<T>(init.method ?? "GET", path, init.body)
}

export interface OutboxItem {
  id: string
  template: string
  toAddress: string
  locale: string
  status: "pending" | "sent" | "failed"
  attempts: number
  lastError: string | null
  createdAt: string
}
export interface Preview {
  subject: string
  html: string
  text: string
  dir: "ltr" | "rtl"
}
export type BoArea = {
  id: string
  countryCode: string
  slug: string
  name: Record<string, string>
  active: boolean
  timezone: string
  deliveryDays: { weekday: number; cutoffTime: string; leadDays: number; active: boolean }[]
  deliveryWindows: { id: string; label: string; startsAt: string; endsAt: string; active: boolean }[]
}
