import { createHmac } from "node:crypto"
import { fileURLToPath } from "node:url"

export const email = process.env.E2E_STAFF_EMAIL
export const password = process.env.E2E_STAFF_PASSWORD
export const secret = process.env.E2E_STAFF_TOTP_SECRET
export const hasStaffCreds = Boolean(email && password && secret)

const D = process.env.E2E_DOMAIN
export const ops = D ? `https://ops.${D}` : "http://ops.localhost:3101"
export const admin = D ? `https://admin.${D}` : "http://admin.localhost:3101"

/** Session files written once by auth.setup.ts (gitignored; they hold live session cookies). */
export const opsState = fileURLToPath(new URL("../.auth/ops.json", import.meta.url))
export const adminState = fileURLToPath(new URL("../.auth/admin.json", import.meta.url))

function b32(s: string) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, "0")
  const out: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(out)
}

export function totp(sec: string, now = Date.now()) {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(Math.floor(now / 30000)))
  const h = createHmac("sha1", b32(sec)).update(buf).digest()
  const o = h[h.length - 1]! & 15
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!
  return String(n % 1_000_000).padStart(6, "0")
}
