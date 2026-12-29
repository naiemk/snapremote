"use client"

import Link from "next/link"
import { useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { Button } from "@snapremote/ui"
import { addVariant, cartCount, currentNotice, findItem, useStore } from "../../lib/cart-store"
import { track } from "../tracker"
import { AuthGate } from "./auth-gate"
import { errorText, field, okText } from "./styles"

export type VariantOption = { id: string; label: string; price: string }

export type TrackedProduct = { id: string; slug: string }

export function AddToCart({ locale, variants, product }: { locale: Locale; variants: VariantOption[]; product?: TrackedProduct }) {
  return (
    <AuthGate locale={locale} guest="lazy">
      <AddForm locale={locale} variants={variants} product={product} />
    </AuthGate>
  )
}

/** Variant and quantity, then one button: it just adds. Recipient, address and date come later, at checkout. */
function AddForm({ locale, variants, product }: { locale: Locale; variants: VariantOption[]; product?: TrackedProduct }) {
  const t = createT(locale)
  const [variantId, setVariantId] = useState(variants[0]?.id ?? "")
  const [qty, setQty] = useState(1)
  const [done, setDone] = useState(false)
  const cart = useStore((s) => s.cart)
  const busy = useStore((s) => s.busy.includes(variantId))
  const notice = useStore((s) => s.notice)
  const inCart = !!findItem(cart, variantId) && cartCount(cart) > 0

  async function add() {
    setDone(false)
    await addVariant(variantId, qty)
    setDone(true)
    if (product && !currentNotice()) track("add_to_cart", { slug: product.slug, productId: product.id, qty })
  }

  return (
    <div className="space-y-3" data-testid="add-to-cart">
      {variants.length > 1 && (
        <label className="block text-sm">
          {t("buy.add.variant")}
          <select className={field} value={variantId} onChange={(e) => { setVariantId(e.target.value); setDone(false) }} data-testid="variant">
            {variants.map((v) => <option key={v.id} value={v.id}>{v.label} ({v.price})</option>)}
          </select>
        </label>
      )}
      <label className="block text-sm">
        {t("buy.add.qty")}
        <input className={field} type="number" inputMode="numeric" min={1} max={99} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
      </label>
      <Button className="h-11 w-full" onClick={add} disabled={busy} data-testid="add-to-cart-btn" data-track="add-to-cart">{t("buy.add.title")}</Button>
      {done && notice && <p className={errorText} role="status">{notice === "mismatch" ? t("shop.hm.mismatch") : notice === "rate_limited" ? t("shop.hm.rateLimited") : t("buy.add.error")}</p>}
      {done && !notice && inCart && (
        <p className={okText} role="status">{t("buy.add.added")} <Link href="/cart" className="font-medium underline">{t("buy.add.viewCart")}</Link></p>
      )}
    </div>
  )
}
