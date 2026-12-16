// Shared mockup components (docs/04 §6). Built on shadcn/ui primitives.
import { Link } from "react-router-dom"
import { Minus, Plus, Clock, TrendingDown, TrendingUp, type LucideIcon } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { useApp } from "@/lib/store"
import { categories, fmtUsd, recipients, statusLabel, type Category, type OrderStatus, type Product } from "@/data/mock"

/** Product "photo": emoji on a tinted tile (no external images in the mockup). */
export function ProductImage({ p, className, size = "md" }: { p: Pick<Product, "emoji" | "cat">; className?: string; size?: "sm" | "md" | "lg" }) {
  const tint = categories.find((c) => c.id === p.cat)?.tint ?? "#F3F4F0"
  const text = size === "sm" ? "text-2xl" : size === "lg" ? "text-8xl" : "text-5xl"
  return (
    <div className={cn("flex aspect-square items-center justify-center rounded-xl", text, className)} style={{ background: tint }}>
      <span aria-hidden>{p.emoji}</span>
    </div>
  )
}

export function PriceTag({ usd, was, weighed, className }: { usd: number; was?: number; weighed?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-baseline gap-1.5 tabular", className)}>
      <span className="font-semibold text-ink-900">{weighed ? "≈ " : ""}{fmtUsd(usd)}</span>
      {was && <span className="text-xs text-ink-400 line-through">{fmtUsd(was)}</span>}
    </div>
  )
}

export function QtyStepper({ qty, onChange, size = "md" }: { qty: number; onChange: (q: number) => void; size?: "sm" | "md" }) {
  const s = size === "sm" ? "icon-sm" : "icon"
  return (
    <div className="inline-flex items-center gap-1 rounded-lg bg-brand-50 p-0.5">
      <Button size={s} variant="ghost" aria-label="Decrease" onClick={() => onChange(qty - 1)}>
        <Minus />
      </Button>
      <span className="min-w-6 text-center text-sm font-semibold tabular">{qty}</span>
      <Button size={s} variant="ghost" aria-label="Increase" onClick={() => onChange(qty + 1)}>
        <Plus />
      </Button>
    </div>
  )
}

export function AddToCart({ p, size = "md" }: { p: Product; size?: "sm" | "md" }) {
  const { qtyOf, setQty, activeRecipientId, t } = useApp()
  const q = qtyOf(p.id)
  if (p.available === "out")
    return (
      <Button size={size === "sm" ? "sm" : "default"} variant="outline" onClick={() => toast("We'll tell you when it's back", { description: p.name })}>
        {t("Notify me", "خبرم کن")}
      </Button>
    )
  if (q > 0) return <QtyStepper size={size} qty={q} onChange={(n) => setQty(p.id, activeRecipientId, n)} />
  return (
    <Button
      size={size === "sm" ? "sm" : "default"}
      onClick={() => {
        setQty(p.id, activeRecipientId, 1)
        const r = recipients.find((x) => x.id === activeRecipientId)
        toast.success(`Added for ${r?.name}`, { description: p.name })
      }}
    >
      <Plus /> {t("Add", "افزودن")}
    </Button>
  )
}

export function ProductCard({ p }: { p: Product }) {
  const { lang } = useApp()
  return (
    <Card className="gap-2 overflow-hidden p-2">
      <Link to={`/shop/p/${p.id}`} className="relative block">
        <ProductImage p={p} />
        {p.badge && <Badge className="absolute start-2 top-2 bg-saffron-500 text-ink-900">{p.badge}</Badge>}
        {p.available === "limited" && <Badge variant="secondary" className="absolute end-2 top-2">Limited</Badge>}
        {p.available === "out" && <Badge variant="destructive" className="absolute end-2 top-2">Out of stock</Badge>}
      </Link>
      <CardContent className="space-y-1 px-1">
        <Link to={`/shop/p/${p.id}`} className="line-clamp-2 min-h-10 text-sm font-medium leading-5">
          {lang === "fa" ? p.fa : p.name}
        </Link>
        <div className="text-xs text-ink-400">{p.unit}</div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <PriceTag usd={p.price} was={p.was} weighed={p.weighed} />
          <AddToCart p={p} size="sm" />
        </div>
      </CardContent>
    </Card>
  )
}

export function CategoryTile({ c }: { c: Category }) {
  const { lang } = useApp()
  return (
    <Link to={`/shop/c/${c.id}`} className="flex flex-col items-center gap-1.5 text-center">
      <div className="flex size-16 items-center justify-center rounded-2xl text-3xl" style={{ background: c.tint }}>
        {c.emoji}
      </div>
      <span className="line-clamp-2 text-xs font-medium">{lang === "fa" ? c.fa : c.name}</span>
    </Link>
  )
}

/** Horizontal recipient selector: whose basket are you shopping for. */
export function RecipientPicker({ compact }: { compact?: boolean }) {
  const { activeRecipientId, setActiveRecipientId, t } = useApp()
  return (
    <div className="flex items-center gap-2 overflow-x-auto pb-1">
      {!compact && <span className="shrink-0 text-xs text-ink-600">{t("Shopping for", "خرید برای")}</span>}
      {recipients.map((r) => (
        <button
          key={r.id}
          onClick={() => setActiveRecipientId(r.id)}
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
            r.id === activeRecipientId ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line-200 bg-white text-ink-600",
          )}
        >
          <span>{r.avatar}</span>
          {r.name.split(" (")[0]}
        </button>
      ))}
      <Link to="/shop/recipients/new" className="shrink-0 rounded-full border border-dashed border-line-200 px-3 py-1 text-sm text-ink-600">
        + {t("Add", "افزودن")}
      </Link>
    </div>
  )
}

const statusStyle: Record<OrderStatus, string> = {
  paid: "bg-info/10 text-info",
  arranging: "bg-saffron-50 text-[#8a5a00]",
  placed: "bg-saffron-50 text-[#8a5a00]",
  out_for_delivery: "bg-brand-50 text-brand-700",
  delivered: "bg-brand-600 text-white",
  issue: "bg-pomegranate-600/10 text-pomegranate-600",
  cancelled: "bg-surface-100 text-ink-400",
}
export function StatusBadge({ status }: { status: OrderStatus }) {
  return <Badge className={cn("border-0", statusStyle[status])}>{statusLabel[status]}</Badge>
}

/** Generic coloured pill for back-office states that are not order statuses. */
export function Pill({ tone = "neutral", children }: { tone?: "neutral" | "good" | "warn" | "bad" | "info"; children: React.ReactNode }) {
  const tones = {
    neutral: "bg-surface-100 text-ink-600",
    good: "bg-brand-50 text-brand-700",
    warn: "bg-saffron-50 text-[#8a5a00]",
    bad: "bg-pomegranate-600/10 text-pomegranate-600",
    info: "bg-info/10 text-info",
  }
  return <Badge className={cn("border-0", tones[tone])}>{children}</Badge>
}

export function KPIStat({ label, value, delta, icon: Icon, hint }: { label: string; value: string; delta?: number; icon?: LucideIcon; hint?: string }) {
  return (
    <Card className="gap-1 p-4">
      <div className="flex items-center justify-between text-xs text-ink-600">
        {label}
        {Icon && <Icon className="size-4 text-ink-400" />}
      </div>
      <div className="text-2xl font-semibold tabular">{value}</div>
      {(delta !== undefined || hint) && (
        <div className="flex items-center gap-1 text-xs">
          {delta !== undefined && (
            <span className={cn("flex items-center gap-0.5 font-medium", delta >= 0 ? "text-brand-600" : "text-pomegranate-600")}>
              {delta >= 0 ? <TrendingUp className="size-3" /> : <TrendingDown className="size-3" />}
              {Math.abs(delta)}%
            </span>
          )}
          {hint && <span className="text-ink-400">{hint}</span>}
        </div>
      )}
    </Card>
  )
}

export function SlaTimer({ mins }: { mins: number }) {
  const tone = mins < 60 ? "bad" : mins < 180 ? "warn" : "good"
  return (
    <Pill tone={tone}>
      <Clock className="size-3" /> {`${Math.floor(mins / 60)}h ${mins % 60}m left`}
    </Pill>
  )
}

export function EmptyState({ emoji, title, body, action }: { emoji: string; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center">
      <div className="text-5xl">{emoji}</div>
      <div className="font-semibold">{title}</div>
      {body && <p className="max-w-xs text-sm text-ink-600">{body}</p>}
      {action}
    </div>
  )
}

/** Page title row used across the back office. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {description && <p className="text-sm text-ink-600">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

/** Visual stand-in for a map. */
export function MapPlaceholder({ className, label = "Map" }: { className?: string; label?: string }) {
  return (
    <div
      className={cn("relative flex items-center justify-center overflow-hidden rounded-xl border border-line-200 text-sm text-ink-600", className)}
      style={{
        backgroundColor: "#EEF2EC",
        backgroundImage: "linear-gradient(#dfe5dc 1px, transparent 1px), linear-gradient(90deg, #dfe5dc 1px, transparent 1px)",
        backgroundSize: "28px 28px",
      }}
    >
      <span className="rounded-md bg-white/80 px-2 py-1">📍 {label}</span>
    </div>
  )
}
