/**
 * The single client IP the shop forwards to the API. The gateway overwrites x-real-ip and
 * x-forwarded-for with $remote_addr, so those are trusted: prefer x-real-ip, else the rightmost
 * x-forwarded-for entry. The client-supplied chain is never forwarded as-is.
 */
export function clientIp(headers: { get(name: string): string | null }): string | null {
  const real = headers.get("x-real-ip")?.trim()
  if (real) return real
  const parts = (headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean)
  return parts.length ? parts[parts.length - 1]! : null
}

/** True when a path segment is "." or ".." (including percent-encoded forms). */
export function isDotSegment(seg: string): boolean {
  let s = seg
  try {
    s = decodeURIComponent(seg)
  } catch {
    return true
  }
  return s === "." || s === ".." || s.includes("/") || s.includes("\\")
}
