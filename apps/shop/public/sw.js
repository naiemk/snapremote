// SnapRemote service worker: Web Push only (no offline caching).
self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  let data = {}
  try { data = event.data ? event.data.json() : {} } catch { /* not JSON: show the generic title */ }
  event.waitUntil(
    self.registration.showNotification(data.title || "SnapRemote", {
      body: data.body || "",
      tag: data.tag,
      data: { url: data.url || "/orders" },
      icon: "/favicon.ico",
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || "/orders"
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) if ("focus" in c) { c.navigate(url); return c.focus() }
      return self.clients.openWindow(url)
    }),
  )
})
