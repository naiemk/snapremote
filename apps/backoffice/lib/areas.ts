import type { MessageKey } from "@snapremote/i18n"

export type Area = "admin" | "ops"
export type AreaItem = { slug: string; label: MessageKey; icon: string; scopes?: string[] }

/** Entry scopes per area (any-of) and nav items. Items without scopes are visible to anyone in the area. */
export const AREAS: Record<Area, { title: MessageKey; enter: string[]; items: AreaItem[] }> = {
  admin: {
    title: "bo.admin.title",
    enter: ["catalog:read", "areas:read", "vendors:read", "countries:read", "pricing:read", "staff:manage", "ledger:read", "content:read", "disputes:read"],
    items: [
      { slug: "", label: "bo.admin.dashboard", icon: "dashboard" },
      { slug: "catalog", label: "bo.admin.catalog", icon: "catalog", scopes: ["catalog:read"] },
      { slug: "pricing", label: "bo.admin.pricing", icon: "pricing", scopes: ["catalog:read"] },
      { slug: "packages", label: "bo.admin.packages", icon: "catalog", scopes: ["catalog:read"] },
      { slug: "content", label: "bo.admin.content", icon: "catalog", scopes: ["content:read"] },
      { slug: "areas", label: "bo.admin.areas", icon: "areas", scopes: ["areas:read"] },
      { slug: "vendors", label: "bo.admin.vendors", icon: "areas", scopes: ["vendors:read"] },
      { slug: "finance", label: "bo.admin.finance", icon: "finance", scopes: ["ledger:read"] },
      { slug: "disputes", label: "bo.admin.disputes", icon: "finance", scopes: ["disputes:read"] },
      { slug: "staff", label: "bo.admin.staff", icon: "staff", scopes: ["staff:manage"] },
      { slug: "reviews", label: "bo.reviews.title", icon: "catalog", scopes: ["reviews:read"] },
      { slug: "compliance", label: "bo.compliance.title", icon: "settings", scopes: ["compliance:read"] },
      { slug: "alerts", label: "bo.alerts.thresholds", icon: "settings", scopes: ["alerts:admin"] },
      { slug: "settings", label: "bo.admin.settings", icon: "settings", scopes: ["countries:read"] },
    ],
  },
  ops: {
    title: "bo.ops.title",
    enter: ["fulfillment:read", "orders:read"],
    items: [
      { slug: "", label: "bo.ops.orders", icon: "orders", scopes: ["fulfillment:read"] },
      { slug: "orders", label: "bo.ops.orderList", icon: "fulfilment", scopes: ["orders:read"] },
      { slug: "notifications", label: "bo.ops.notifications", icon: "notifications", scopes: ["notifications:read"] },
      { slug: "care", label: "bo.care.title", icon: "notifications", scopes: ["care:read"] },
      { slug: "alerts", label: "bo.alerts.title", icon: "notifications", scopes: ["alerts:read"] },
      { slug: "proposals", label: "bo.proposals.title", icon: "notifications", scopes: ["orders:read"] },
      { slug: "customers", label: "bo.care.customers", icon: "staff", scopes: ["customers:read"] },
      { slug: "compliance", label: "bo.ops.compliance", icon: "settings", scopes: ["compliance:read"] },
    ],
  },
}
