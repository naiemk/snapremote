import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { ChevronLeft } from "lucide-react"
import { useApp } from "@/lib/store"

export function Page({ children, narrow = true }: { children: ReactNode; narrow?: boolean }) {
  return <div className={`mx-auto w-full space-y-4 px-4 py-4 pb-24 ${narrow ? "max-w-3xl" : "max-w-5xl"}`}>{children}</div>
}
export function Back({ to, label }: { to: string; label: string }) {
  const { lang } = useApp()
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-sm text-ink-600">
      <ChevronLeft className={`size-4 ${lang === "fa" ? "rotate-180" : ""}`} />
      {label}
    </Link>
  )
}
export function H1({ children, sub, action }: { children: ReactNode; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">{children}</h1>
        {sub && <p className="text-sm text-ink-600">{sub}</p>}
      </div>
      {action}
    </div>
  )
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium text-ink-900">{label}</span>
      {children}
      {hint && <span className="block text-xs text-ink-400">{hint}</span>}
    </label>
  )
}
