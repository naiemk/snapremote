// Commerce components (docs/04 §6). Presentational and RTL-safe (logical props only);
// all text and formatting comes from props so apps own i18n.
import * as React from "react"
import { Minus, Plus } from "lucide-react"
import { Badge } from "./badge"
import { Button } from "./button"
import { Card, CardContent } from "./card"
import { cn } from "../lib/utils"

export function PriceTag({ price, was, approx, className }: { price: string; was?: string; approx?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-baseline gap-1.5 tabular", className)}>
      <span className="font-semibold text-ink-900">
        {approx ? "≈ " : ""}
        {price}
      </span>
      {was && <span className="text-xs text-ink-400 line-through">{was}</span>}
    </div>
  )
}

export type ProductCardProps = {
  name: string
  unit?: string
  price: string
  was?: string
  approx?: boolean
  href?: string
  image?: React.ReactNode
  badge?: string
  /** Rendered in the bottom corner, e.g. an add-to-cart button. */
  action?: React.ReactNode
  className?: string
}

export function ProductCard({ name, unit, price, was, approx, href, image, badge, action, className }: ProductCardProps) {
  const Title = href ? "a" : "span"
  return (
    <Card className={cn("gap-2 overflow-hidden p-2", className)}>
      <div className="relative block">
        <div className="flex aspect-square items-center justify-center rounded-xl bg-surface-100 text-5xl">{image}</div>
        {badge && <Badge className="absolute start-2 top-2 bg-saffron-500 text-ink-900">{badge}</Badge>}
      </div>
      <CardContent className="space-y-1 px-1">
        <Title {...(href ? { href } : {})} className="line-clamp-2 min-h-10 text-sm font-medium leading-5">
          {name}
        </Title>
        {unit && <div className="text-xs text-ink-400">{unit}</div>}
        <div className="flex items-center justify-between gap-2 pt-1">
          <PriceTag price={price} was={was} approx={approx} />
          {action}
        </div>
      </CardContent>
    </Card>
  )
}

export type CartLineProps = {
  name: string
  unit?: string
  qty: string
  lineTotal: string
  image?: React.ReactNode
  decreaseLabel: string
  increaseLabel: string
  onDecrease?: () => void
  onIncrease?: () => void
  className?: string
}

export function CartLine({ name, unit, qty, lineTotal, image, decreaseLabel, increaseLabel, onDecrease, onIncrease, className }: CartLineProps) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <div className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-surface-100 text-2xl">{image}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        {unit && <div className="text-xs text-ink-400">{unit}</div>}
      </div>
      <div className="inline-flex items-center gap-1 rounded-lg bg-brand-50 p-0.5">
        <Button size="icon-sm" variant="ghost" aria-label={decreaseLabel} onClick={onDecrease}>
          <Minus />
        </Button>
        <span className="min-w-6 text-center text-sm font-semibold tabular">{qty}</span>
        <Button size="icon-sm" variant="ghost" aria-label={increaseLabel} onClick={onIncrease}>
          <Plus />
        </Button>
      </div>
      <div className="w-16 text-end text-sm font-semibold tabular">{lineTotal}</div>
    </div>
  )
}

export type OrderStatus = "paid" | "arranging" | "placed" | "out_for_delivery" | "delivered" | "issue" | "cancelled"

const statusStyle: Record<OrderStatus, string> = {
  paid: "bg-info/10 text-info",
  arranging: "bg-saffron-50 text-[#8a5a00]",
  placed: "bg-saffron-50 text-[#8a5a00]",
  out_for_delivery: "bg-brand-50 text-brand-700",
  delivered: "bg-brand-600 text-white",
  issue: "bg-pomegranate-600/10 text-pomegranate-600",
  cancelled: "bg-surface-100 text-ink-400",
}

export function StatusBadge({ status, label }: { status: OrderStatus; label: string }) {
  return <Badge className={cn("border-0", statusStyle[status])}>{label}</Badge>
}
