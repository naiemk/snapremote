"use client"

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { createT, type Locale } from "@snapremote/i18n"
import { ApiFail, api } from "../../lib/api"
import { AuthGate } from "./auth-gate"
import { errorText } from "./styles"
import { PENDING_ORDER_KEY } from "./checkout-view"

/** Pay link target (email, subscriptions page): start or reuse the order's payment, then go to its approval page. */
export function PayOrder({ locale }: { locale: Locale }) {
  return <AuthGate locale={locale} guest="accept"><Inner locale={locale} /></AuthGate>
}

function Inner({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const qs = useSearchParams()
  const [failed, setFailed] = useState(false)
  const [held, setHeld] = useState(false)
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    const id = qs.get("order")
    if (!id) { setFailed(true); return }
    api.payOrder(id).then(
      (r) => {
        if (!r.payment.approvalUrl) { setFailed(true); return }
        sessionStorage.setItem(PENDING_ORDER_KEY, id)
        location.href = r.payment.approvalUrl
      },
      (e) => { if (e instanceof ApiFail && e.code === "order_on_hold") setHeld(true); else setFailed(true) },
    )
  }, [qs])
  if (held) return (
    <div className="space-y-2" data-testid="compliance-hold">
      <p className="text-sm" role="status">{t("compliance.hold.payBlocked")}</p>
      <Link href="/orders" className="text-sm underline">{t("nav.orders")}</Link>
    </div>
  )
  return failed ? (
    <div className="space-y-2">
      <p className={errorText} role="alert">{t("buy.co.payError")}</p>
      <Link href="/orders" className="text-sm underline">{t("nav.orders")}</Link>
    </div>
  ) : (
    <p className="text-sm text-ink-600" role="status">{t("buy.return.working")}</p>
  )
}
