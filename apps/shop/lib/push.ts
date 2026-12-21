/** Browser helpers for Web Push. All functions are safe to call where push is unsupported. */
export const pushSupported = (): boolean =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window

export function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"))
  const out = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration("/sw.js")
  return (await reg?.pushManager.getSubscription()) ?? null
}

/** Asks permission, registers the worker and returns the browser subscription as JSON, or null if the user declined. */
export async function subscribeBrowser(publicKey: string): Promise<PushSubscriptionJSON | null> {
  if (!pushSupported()) return null
  if ((await Notification.requestPermission()) !== "granted") return null
  const reg = await navigator.serviceWorker.register("/sw.js")
  await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }))
  return sub.toJSON()
}

export async function unsubscribeBrowser(): Promise<string | null> {
  const sub = await currentSubscription()
  if (!sub) return null
  const endpoint = sub.endpoint
  await sub.unsubscribe()
  return endpoint
}

type PushKeys = { endpoint: string; keys: { p256dh: string; auth: string } }
const toKeys = (sub: PushSubscriptionJSON | null): PushKeys | null =>
  sub?.endpoint && sub.keys?.p256dh && sub.keys.auth ? { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } } : null

/**
 * Subscribes this browser and registers it with the API. A shared browser may still hold the previous account's
 * endpoint, which the API refuses with 409 `endpoint_in_use`: drop that browser subscription, subscribe afresh and
 * register the new endpoint. Returns false when permission was declined or the subscription is unusable.
 */
export async function subscribeAndRegister(publicKey: string, register: (sub: PushKeys) => Promise<unknown>): Promise<boolean> {
  const first = toKeys(await subscribeBrowser(publicKey))
  if (!first) return false
  try {
    await register(first)
  } catch (err) {
    if ((err as { status?: number; code?: string })?.status !== 409 || (err as { code?: string }).code !== "endpoint_in_use") throw err
    await unsubscribeBrowser()
    const fresh = toKeys(await subscribeBrowser(publicKey))
    if (!fresh) return false
    await register(fresh)
  }
  return true
}
