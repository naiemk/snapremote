"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { api } from "../../lib/api"
import { errorText } from "./styles"
import { PENDING_ORDER_KEY } from "./checkout-view"

/** PayPal return route: capture the approved payment, then show the order. */
export function PaymentReturn({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const router = useRouter()
  const qs = useSearchParams()
  const [state, setState] = useState<"working" | "failed">("working")
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const id = qs.get("order") ?? sessionStorage.getItem(PENDING_ORDER_KEY)
    if (!id) { setState("failed"); return }
    api.capture(id).then(
      (r) => { sessionStorage.removeItem(PENDING_ORDER_KEY); router.replace(`/orders/${id}?placed=${r.pending ? "pending" : "1"}`) },
      () => setState("failed"),
    )
  }, [qs, router])
  return state === "working" ? (
    <p className="text-sm text-ink-600" role="status">{t("buy.return.working")}</p>
  ) : (
    <div className="space-y-2">
      <p className={errorText} role="alert">{t("buy.return.failed")}</p>
      <Link href="/orders" className="text-sm underline">{t("nav.orders")}</Link>
    </div>
  )
}
