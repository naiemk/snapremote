import { normalizeDigits } from "@snapremote/i18n"

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
export const E164_RE = /^\+[1-9]\d{6,14}$/

/** Strips spaces, dashes, brackets and converts Persian digits; returns "" when empty. */
export const cleanPhone = (v: string) => normalizeDigits(v).replace(/[\s\-().]/g, "")
export const validEmail = (v: string) => EMAIL_RE.test(v.trim())
export const validWhatsapp = (v: string) => E164_RE.test(cleanPhone(v))
export function validQty(v: string): number | null {
  const n = Number(normalizeDigits(v.trim()))
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null
}
