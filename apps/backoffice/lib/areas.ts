import type { MessageKey } from "@snapremote/i18n"

export type Area = "admin" | "ops"
export type AreaItem = { slug: string; label: MessageKey; icon: string }

export const AREAS: Record<Area, { title: MessageKey; items: AreaItem[] }> = {
  admin: {
    title: "bo.admin.title",
    items: [
      { slug: "", label: "bo.admin.dashboard", icon: "dashboard" },
      { slug: "catalog", label: "bo.admin.catalog", icon: "catalog" },
      { slug: "pricing", label: "bo.admin.pricing", icon: "pricing" },
      { slug: "countries", label: "bo.admin.countries", icon: "countries" },
      { slug: "staff", label: "bo.admin.staff", icon: "staff" },
      { slug: "finance", label: "bo.admin.finance", icon: "finance" },
      { slug: "alerts", label: "bo.admin.alerts", icon: "alerts" },
      { slug: "settings", label: "bo.admin.settings", icon: "settings" },
    ],
  },
  ops: {
    title: "bo.ops.title",
    items: [
      { slug: "", label: "bo.ops.orders", icon: "orders" },
      { slug: "fulfilment", label: "bo.ops.fulfilment", icon: "fulfilment" },
      { slug: "substitutions", label: "bo.ops.substitutions", icon: "substitutions" },
      { slug: "notifications", label: "bo.ops.notifications", icon: "notifications" },
      { slug: "support", label: "bo.ops.support", icon: "support" },
    ],
  },
}
