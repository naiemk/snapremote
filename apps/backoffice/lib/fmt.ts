export const money = (minor: number, currency: string) => `${(minor / 100).toFixed(2)} ${currency}`
export const when = (iso: string | null | undefined) => (iso ? iso.replace("T", " ").slice(0, 16) : "-")
