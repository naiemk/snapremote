import type { Locale } from "@snapremote/i18n"

const TAGS: Record<Locale, string> = { en: "en-US", sv: "sv-SE", fa: "fa-IR", tr: "tr-TR" }

/** Format integer minor units (cents) per locale. Never goes through float arithmetic beyond the final /100 for display. */
export function formatMinor(amountMinor: number, currency: string, locale: Locale): string {
  return new Intl.NumberFormat(TAGS[locale], { style: "currency", currency }).format(amountMinor / 100)
}

export type FreeDeliveryHint = { kind: "free" } | { kind: "away"; amountMinor: number } | { kind: "none" }

/** Maps a quote delivery's amountToFreeDeliveryMinor to the copy to show. */
export function freeDeliveryHint(amountToFreeMinor: number | null, freeDelivery: boolean): FreeDeliveryHint {
  if (freeDelivery || amountToFreeMinor === 0) return { kind: "free" }
  if (amountToFreeMinor === null) return { kind: "none" }
  return { kind: "away", amountMinor: amountToFreeMinor }
}

/** Progress 0..100 toward the free-delivery threshold, given what is still missing and the subtotal. */
export function thresholdPercent(subtotalMinor: number, amountToFreeMinor: number | null): number {
  if (amountToFreeMinor === null) return 0
  const total = subtotalMinor + amountToFreeMinor
  if (total <= 0) return 100
  return Math.max(0, Math.min(100, Math.round((subtotalMinor / total) * 100)))
}
