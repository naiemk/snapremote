import { money as toMoney, toDecimalString } from "@snapremote/money"

/** Exponent-aware decimal amount plus currency code, from integer minor units. */
export const money = (minor: number, currency: string) => `${toDecimalString(toMoney(minor, currency))} ${currency}`
export const when = (iso: string | null | undefined) => (iso ? iso.replace("T", " ").slice(0, 16) : "-")
