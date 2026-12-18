import { NextResponse } from "next/server"
import { requireScope } from "../../../../../lib/auth"
import { apiCall } from "../../../../../lib/session"

export const dynamic = "force-dynamic"

const REPORTS = new Set(["trial_balance", "pnl_by_month", "sales_register", "wallet_liability", "balance_sheet"])
const PASS = ["from", "to", "asOf", "currency"]

/** Streams a finance CSV from the API (export_report) as a download. */
export async function GET(req: Request, ctx: { params: Promise<{ report: string }> }) {
  await requireScope("finance:read")
  const { report } = await ctx.params
  if (!REPORTS.has(report)) return new NextResponse("unknown report", { status: 404 })
  const src = new URL(req.url).searchParams
  const q = new URLSearchParams()
  for (const k of PASS) {
    const v = src.get(k)
    if (v) q.set(k, v)
  }
  const res = await apiCall("GET", `/v1/reports/export/${report}${q.size ? `?${q}` : ""}`)
  if (!res.ok) return new NextResponse("export failed", { status: res.status })
  const out = (await res.json()) as { filename: string; csv: string }
  return new NextResponse(out.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${out.filename.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
      "cache-control": "no-store",
    },
  })
}
