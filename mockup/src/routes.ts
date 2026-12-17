// Single route registry. App.tsx builds the router from it; the Hub page lists it.
// `file` is relative to src/pages (without .tsx). `sample` is a clickable example URL for paths with params.

export type AppKey = "shop" | "admin" | "fulfiller" | "public"
export type RouteDef = { path: string; file: string; title: string; app: AppKey; group: string; sample?: string; chrome?: false }

export const routes: RouteDef[] = [
  // ── Shop (buyer abroad) ──
  { app: "shop", group: "Browse", path: "/shop", file: "shop/Home", title: "Home" },
  { app: "shop", group: "Browse", path: "/shop/c/:id", file: "shop/Category", title: "Category", sample: "/shop/c/fruit" },
  { app: "shop", group: "Browse", path: "/shop/p/:id", file: "shop/Product", title: "Product detail", sample: "/shop/p/p1" },
  { app: "shop", group: "Browse", path: "/shop/search", file: "shop/Search", title: "Search" },
  { app: "shop", group: "Browse", path: "/shop/occasions/holiday", file: "shop/Occasion", title: "Occasion: Holiday feast" },
  { app: "shop", group: "Packages", path: "/shop/packages", file: "shop/Packages", title: "Weekly & monthly packages" },
  { app: "shop", group: "Packages", path: "/shop/packages/:id", file: "shop/PackageDetail", title: "Package detail & subscribe", sample: "/shop/packages/k2" },
  { app: "shop", group: "Checkout", path: "/shop/cart", file: "shop/Cart", title: "Cart (split by recipient)" },
  { app: "shop", group: "Checkout", path: "/shop/checkout", file: "shop/Checkout", title: "Checkout" },
  { app: "shop", group: "Checkout", path: "/shop/checkout/success", file: "shop/Success", title: "Order confirmed" },
  { app: "shop", group: "My account", path: "/shop/orders", file: "shop/Orders", title: "My orders" },
  { app: "shop", group: "My account", path: "/shop/orders/:id", file: "shop/OrderDetail", title: "Order tracking & proof of delivery", sample: "/shop/orders/SR-10479" },
  { app: "shop", group: "My account", path: "/shop/recipients", file: "shop/Recipients", title: "Recipients" },
  { app: "shop", group: "My account", path: "/shop/recipients/:id", file: "shop/RecipientEdit", title: "Add / edit recipient", sample: "/shop/recipients/new" },
  { app: "shop", group: "My account", path: "/shop/subscriptions", file: "shop/Subscriptions", title: "Subscriptions" },
  { app: "shop", group: "My account", path: "/shop/subscriptions/:id", file: "shop/SubscriptionDetail", title: "Manage subscription (skip, pause, customise)", sample: "/shop/subscriptions/s1" },
  { app: "shop", group: "My account", path: "/shop/wallet", file: "shop/Wallet", title: "Wallet & credits" },
  { app: "shop", group: "My account", path: "/shop/account", file: "shop/Account", title: "Account & settings" },
  { app: "shop", group: "My account", path: "/shop/help", file: "shop/Help", title: "Help & support" },
  { app: "shop", group: "Auth", path: "/shop/signin", file: "shop/SignIn", title: "Sign in / sign up", chrome: false },
  { app: "public", group: "Recipient", path: "/t/:token", file: "public/Track", title: "Recipient tracking link (FA)", sample: "/t/x7k2m9", chrome: false },

  // ── Back office ──
  { app: "admin", group: "Auth", path: "/admin/login", file: "admin/Login", title: "Staff sign-in (2FA)", chrome: false },
  { app: "admin", group: "Operations", path: "/admin", file: "admin/Dashboard", title: "Ops dashboard" },
  { app: "admin", group: "Operations", path: "/admin/orders", file: "admin/Orders", title: "Orders" },
  { app: "admin", group: "Operations", path: "/admin/orders/:id", file: "admin/OrderDetail", title: "Order detail", sample: "/admin/orders/SR-10482" },
  { app: "admin", group: "Operations", path: "/admin/fulfillment", file: "admin/Fulfillment", title: "Fulfillment queue" },
  { app: "admin", group: "Operations", path: "/admin/fulfillment/:id", file: "admin/FulfillmentDetail", title: "Fulfillment order (place, reconcile)", sample: "/admin/fulfillment/SR-10482" },
  { app: "admin", group: "Operations", path: "/admin/vendors", file: "admin/Vendors", title: "Vendor directory" },
  { app: "admin", group: "Operations", path: "/admin/fulfillers", file: "admin/Fulfillers", title: "Fulfillers & floats" },
  { app: "admin", group: "Operations", path: "/admin/areas", file: "admin/Areas", title: "Service areas & cutoffs" },
  { app: "admin", group: "Customers", path: "/admin/customers", file: "admin/Customers", title: "Customers" },
  { app: "admin", group: "Customers", path: "/admin/customers/:id", file: "admin/Customer360", title: "Customer 360", sample: "/admin/customers/c1" },
  { app: "admin", group: "Customers", path: "/admin/care", file: "admin/Care", title: "Care inbox" },
  { app: "admin", group: "Catalog", path: "/admin/catalog", file: "admin/Catalog", title: "Catalog" },
  { app: "admin", group: "Catalog", path: "/admin/catalog/:id", file: "admin/ProductEdit", title: "Edit product", sample: "/admin/catalog/p1" },
  { app: "admin", group: "Catalog", path: "/admin/review", file: "admin/Review", title: "Review queue (agent proposals)" },
  { app: "admin", group: "Catalog", path: "/admin/packages", file: "admin/Packages", title: "Package planner" },
  { app: "admin", group: "Catalog", path: "/admin/pricing", file: "admin/Pricing", title: "Pricing & margins" },
  { app: "admin", group: "Finance (CFO)", path: "/admin/finance", file: "admin/Finance", title: "CFO dashboard" },
  { app: "admin", group: "Finance (CFO)", path: "/admin/finance/ledger", file: "admin/Ledger", title: "Ledger & journal" },
  { app: "admin", group: "Finance (CFO)", path: "/admin/finance/treasury", file: "admin/Treasury", title: "Treasury, payouts & floats" },
  { app: "admin", group: "Finance (CFO)", path: "/admin/finance/disputes", file: "admin/Disputes", title: "Disputes & refunds" },
  { app: "admin", group: "Finance (CFO)", path: "/admin/finance/reports", file: "admin/Reports", title: "Reports & close" },
  { app: "admin", group: "Risk & control", path: "/admin/alerts", file: "admin/Alerts", title: "Alerts & rules" },
  { app: "admin", group: "Risk & control", path: "/admin/compliance", file: "admin/Compliance", title: "Compliance & screening" },
  { app: "admin", group: "Risk & control", path: "/admin/audit", file: "admin/Audit", title: "Audit log" },
  { app: "admin", group: "AI agents", path: "/admin/agents", file: "admin/Agents", title: "Agents & MCP" },
  { app: "admin", group: "Settings", path: "/admin/settings", file: "admin/Settings", title: "Settings (rails, fees, kill switch)" },
  { app: "admin", group: "Settings", path: "/admin/settings/staff", file: "admin/Staff", title: "Staff & roles" },

  // ── Fulfiller phone app (local side) ──
  { app: "fulfiller", group: "Fulfiller app", path: "/fulfiller", file: "fulfiller/Queue", title: "My queue" },
  { app: "fulfiller", group: "Fulfiller app", path: "/fulfiller/task/:id", file: "fulfiller/Task", title: "Task: place, receipt, proof of delivery", sample: "/fulfiller/task/SR-10482" },
  { app: "fulfiller", group: "Fulfiller app", path: "/fulfiller/float", file: "fulfiller/Float", title: "My float & receipts" },
]
