/** `admin.*` / `ops.*`, or a prefixed form such as `sr-admin.*` / `sr-ops.*` (one-level subdomains under a shared domain). */
const AREA_HOST = /^(?:[a-z0-9]+-)?(admin|ops)\./

export function areaForHost(host: string | null | undefined): "admin" | "ops" | null {
  const m = AREA_HOST.exec((host ?? "").toLowerCase())
  return m ? (m[1] as "admin" | "ops") : null
}
