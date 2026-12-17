import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { initialLang, rememberLang, startTranslating, stopTranslating } from "@/lib/i18n"
import { productById, recipients } from "@/data/mock"

export type CartLine = { productId: string; qty: number; recipientId: string }
export type Lang = "en" | "fa" | "sv"

type AppState = {
  lang: Lang
  setLang: (l: Lang) => void
  /** pick English or Farsi copy */
  t: (en: string, fa: string) => string
  currency: "USD" | "EUR" | "CAD"
  setCurrency: (c: "USD" | "EUR" | "CAD") => void
  activeRecipientId: string
  setActiveRecipientId: (id: string) => void
  cart: CartLine[]
  add: (productId: string, qty?: number, recipientId?: string) => void
  setQty: (productId: string, recipientId: string, qty: number) => void
  clear: () => void
  qtyOf: (productId: string, recipientId?: string) => number
  cartCount: number
  cartTotal: number
  signedIn: boolean
  setSignedIn: (b: boolean) => void
}

const Ctx = createContext<AppState | null>(null)

const seedCart: CartLine[] = [
  { productId: "p1", qty: 2, recipientId: "r1" },
  { productId: "p15", qty: 1, recipientId: "r1" },
  { productId: "p4", qty: 2, recipientId: "r1" },
  { productId: "p11", qty: 1, recipientId: "r1" },
  { productId: "p20", qty: 1, recipientId: "r3" },
  { productId: "p21", qty: 2, recipientId: "r3" },
  { productId: "p13", qty: 2, recipientId: "r3" },
]

export function AppProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(initialLang)
  const [currency, setCurrency] = useState<"USD" | "EUR" | "CAD">("USD")
  const [activeRecipientId, setActiveRecipientId] = useState(recipients[0].id)
  const [cart, setCart] = useState<CartLine[]>(seedCart)
  const [signedIn, setSignedIn] = useState(true)

  useEffect(() => {
    document.documentElement.dir = lang === "fa" ? "rtl" : "ltr"
    document.documentElement.lang = lang
    rememberLang(lang)
    if (lang === "fa" || lang === "sv") startTranslating(lang)
    else stopTranslating()
  }, [lang])

  const value = useMemo<AppState>(() => {
    const setQty = (productId: string, recipientId: string, qty: number) =>
      setCart((c) => {
        const same = (l: CartLine) => l.productId === productId && l.recipientId === recipientId
        if (qty <= 0) return c.filter((l) => !same(l))
        if (c.some(same)) return c.map((l) => (same(l) ? { ...l, qty } : l))
        return [...c, { productId, qty, recipientId }]
      })
    const qtyOf = (productId: string, recipientId = activeRecipientId) =>
      cart.find((l) => l.productId === productId && l.recipientId === recipientId)?.qty ?? 0
    return {
      lang,
      setLang,
      t: (en, fa) => (lang === "fa" ? fa : en),
      currency,
      setCurrency,
      activeRecipientId,
      setActiveRecipientId,
      cart,
      add: (productId, qty = 1, recipientId = activeRecipientId) => setQty(productId, recipientId, qtyOf(productId, recipientId) + qty),
      setQty,
      clear: () => setCart([]),
      qtyOf,
      cartCount: cart.reduce((s, l) => s + l.qty, 0),
      cartTotal: cart.reduce((s, l) => s + l.qty * productById(l.productId).price, 0),
      signedIn,
      setSignedIn,
    }
  }, [lang, currency, activeRecipientId, cart, signedIn])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useApp() {
  const v = useContext(Ctx)
  if (!v) throw new Error("useApp outside AppProvider")
  return v
}
