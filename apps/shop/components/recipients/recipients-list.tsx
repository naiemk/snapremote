"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import type { RecipientDto } from "@snapremote/schemas"
import { createT, type Locale } from "@snapremote/i18n"
import { Badge, Button, Card, CardContent } from "@snapremote/ui"
import { ApiFail, api } from "../../lib/api"

export function RecipientsList({ locale }: { locale: Locale }) {
  const t = createT(locale)
  const [data, setData] = useState<{ recipients: RecipientDto[]; unavailableCount: number } | null>(null)
  const [state, setState] = useState<"loading" | "ok" | "signin" | "error">("loading")
  useEffect(() => {
    api.listRecipients().then(
      (d) => { setData(d); setState("ok") },
      (e: unknown) => setState(e instanceof ApiFail && (e.status === 401 || e.status === 403) ? "signin" : "error"),
    )
  }, [])
  if (state === "loading") return <p className="text-sm text-ink-600">{t("common.loading")}</p>
  if (state === "signin") return <p className="text-sm text-ink-600">{t("rcp.signin")}</p>
  if (state === "error" || !data) return <p className="text-sm text-red-600">{t("rcp.error")}</p>
  return (
    <div className="space-y-3">
      {data.unavailableCount > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("rcp.unavailable", { n: data.unavailableCount })}</p>}
      {data.recipients.length === 0 && <p className="text-sm text-ink-600">{t("rcp.empty")}</p>}
      {data.recipients.map((r) => (
        <Link key={r.id} href={`/recipients/${r.id}`} className="block">
          <Card>
            <CardContent className="flex items-center justify-between gap-3 py-4">
              <div className="min-w-0">
                <p className="truncate font-medium">{r.name}</p>
                <p className="truncate text-xs text-ink-600" dir="ltr">{r.phone ?? ""}</p>
              </div>
              <Badge variant="outline">{t(`country.${r.countryCode}`)}</Badge>
            </CardContent>
          </Card>
        </Link>
      ))}
      <Button asChild className="w-full sm:w-auto"><Link href="/recipients/new">{t("rcp.add")}</Link></Button>
    </div>
  )
}
