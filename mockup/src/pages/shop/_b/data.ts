import { orders, type Order, type OrderStatus } from "@/data/mock"

export const extraOrders: Order[] = [
  { id: "SR-10455", date: "2 Dec", buyer: "Daniel Brooks", country: "🇨🇦", recipient: "Dad (Robert)", city: "Austin, TX · Downtown", deliveryDay: "Thu 4 Dec", window: "Morning", status: "delivered", total: 38.5, items: 10, rail: "card", vendor: "FreshMart", fulfiller: "Jake M." },
  { id: "SR-10431", date: "25 Nov", buyer: "Daniel Brooks", country: "🇨🇦", recipient: "Emily (sister)", city: "Austin, TX · Zilker", deliveryDay: "Wed 26 Nov", window: "Evening", status: "delivered", total: 52.0, items: 6, rail: "card", vendor: "FreshMart Express", fulfiller: "Hannah H.", gift: "Happy birthday Sara!" },
  { id: "SR-10402", date: "10 Nov", buyer: "Daniel Brooks", country: "🇨🇦", recipient: "Mom (Linda)", city: "Austin, TX · Downtown", deliveryDay: "Wed 12 Nov", window: "Morning", status: "cancelled", total: 27.6, items: 5, rail: "card" },
]
export const allOrders: Order[] = [...orders, ...extraOrders]
export const myOrders = allOrders.filter((o) => o.buyer === "Daniel Brooks")
export const isActive = (s: OrderStatus) => ["paid", "arranging", "placed", "out_for_delivery", "issue"].includes(s)

export type Line = { pid: string; qty: number; est?: boolean; final?: number; sub?: string }
/** Deterministic item lines for any order. */
export function linesFor(o: Order): Line[] {
  const base: Line[] = [
    { pid: "p1", qty: 2, est: true, final: 3.1 },
    { pid: "p28", qty: 2, sub: "Dairy Co. yogurt (Farmhouse out of stock)" },
    { pid: "p15", qty: 1 },
    { pid: "p4", qty: 2 },
    { pid: "p13", qty: 2 },
    { pid: "p11", qty: 1 },
  ]
  return base.slice(0, Math.max(3, Math.min(6, Math.round(o.items / 3))))
}

export const timelineSteps = [
  { id: "paid", en: "Paid", fa: "پرداخت شد" },
  { id: "arranging", en: "Being arranged", fa: "در حال هماهنگی" },
  { id: "placed", en: "Placed with vendor", fa: "ثبت نزد فروشنده" },
  { id: "out_for_delivery", en: "Out for delivery", fa: "در مسیر تحویل" },
  { id: "delivered", en: "Delivered", fa: "تحویل شد" },
]
export const stepIndex = (s: OrderStatus) => (s === "issue" ? 4 : s === "cancelled" ? -1 : timelineSteps.findIndex((x) => x.id === s))

export const walletHistory = [
  { id: "w1", kind: "credit", title: "Settle-up · SR-10474", note: "Pomegranates weighed 0.6 kg under estimate", amt: 1.2, date: "14 Dec" },
  { id: "w2", kind: "refund", title: "Refund · SR-10473", note: "Order cancelled before purchase", amt: 27.6, date: "13 Dec" },
  { id: "w3", kind: "debit", title: "Paid with wallet · SR-10478", note: "Grandma Dorothy delivery", amt: -41.3, date: "15 Dec" },
  { id: "w4", kind: "topup", title: "Top-up", note: "Visa •••• 4242", amt: 30, date: "6 Dec" },
  { id: "w5", kind: "credit", title: "Settle-up · SR-10455", note: "Cucumbers cheaper than estimate", amt: 0.5, date: "4 Dec" },
  { id: "w6", kind: "gift", title: "Gift credit from Dariush", note: "Thanks for the tip!", amt: 5, date: "1 Dec" },
]

export type Sub = { id: string; plan: string; planId: string; recipientId: string; day: string; freq: "weekly" | "monthly"; status: "active" | "paused"; price: number; next: string; pausedUntil?: string }
export const subs: Sub[] = [
  { id: "s1", plan: "Family · Standard", planId: "k2", recipientId: "r1", day: "Wednesday", freq: "weekly", status: "active", price: 69, next: "Wed 17 Dec" },
  { id: "s2", plan: "Monthly pantry", planId: "k5", recipientId: "r3", day: "1st of month", freq: "monthly", status: "paused", price: 149, next: "Paused until 1 Feb", pausedUntil: "1 Feb" },
]
export const boxItems = [
  { pid: "p15", qty: 1 }, { pid: "p9", qty: 4 }, { pid: "p12", qty: 1 }, { pid: "p4", qty: 3 },
  { pid: "p3", qty: 2 }, { pid: "p13", qty: 4 }, { pid: "p19", qty: 1 }, { pid: "p6", qty: 1 },
]
export const upcoming = ["Wed 17 Dec", "Wed 24 Dec", "Wed 31 Dec", "Wed 7 Jan", "Wed 14 Jan"]
