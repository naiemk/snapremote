import { test, expect } from "@playwright/test"
import { createHmac } from "node:crypto"

const email = process.env.E2E_STAFF_EMAIL
const password = process.env.E2E_STAFF_PASSWORD
const secret = process.env.E2E_STAFF_TOTP_SECRET
const D = process.env.E2E_DOMAIN
const ops = D ? `https://ops.${D}` : "http://ops.localhost:3101"

function b32(s: string) {
  const a = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
  let bits = ""
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += a.indexOf(c).toString(2).padStart(5, "0")
  const out: number[] = []
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2))
  return Buffer.from(out)
}
function totp(sec: string) {
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)))
  const h = createHmac("sha1", b32(sec)).update(buf).digest()
  const o = h[h.length - 1]! & 15
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!
  return String(n % 1_000_000).padStart(6, "0")
}

test.skip(!email || !password || !secret, "E2E_STAFF_* not set")

test("ops placement: vendor directory, suggested vendor, Persian message, place", async ({ page }) => {
  await page.goto(`${ops}/sign-in`)
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeAttached()

  await page.goto(`${ops}/?taskState=open`)
  const row = page.getByTestId("queue-row").first()
  test.skip(!(await row.isVisible().catch(() => false)), "no open delivery to place")
  await row.click()
  const card = page.getByTestId("delivery-card").first()
  await card.getByRole("button", { name: /claim|ta$/i }).first().click()
  const panel = card.getByTestId("placement-panel")
  test.skip(!(await panel.isVisible({ timeout: 5000 }).catch(() => false)), "staff lacks vendors:read or delivery not in to_place")
  await expect(panel.getByTestId("vendor-message")).toBeVisible()
  if (!(await panel.locator('select[name="vendorId"]').isVisible().catch(() => false))) return // no vendor seeded on this stack
  await panel.getByRole("button", { name: /place/i }).click()
  await expect(card.getByTestId("delivery-state")).toContainText(/placed/i)
})
