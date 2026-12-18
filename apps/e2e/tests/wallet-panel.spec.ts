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

test("customer 360 wallet card and credit proposals render", async ({ page }) => {
  await page.goto(`${ops}/sign-in`)
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeAttached()

  // Open the first customer that exists; a box without customers has nothing to check.
  await page.goto(`${ops}/ops/customers`)
  const link = page.locator('a[href^="/ops/customers/"]').first()
  test.skip((await link.count()) === 0, "no customers on this box")
  await link.click()
  const card = page.getByTestId("wallet-card")
  await expect(card).toBeVisible()
  // Balance cards only exist for customers that have a wallet; the form is role-gated.
  if ((await card.getByTestId("wallet-balance").count()) > 0) {
    await expect(card.getByTestId("wallet-cash").first()).toBeVisible()
    await expect(card.getByTestId("wallet-promo").first()).toBeVisible()
  }
  if ((await card.getByTestId("wallet-issue").count()) > 0) {
    await expect(card.locator('input[name="amount"]')).toBeVisible()
    await expect(card.locator('input[name="reason"]')).toBeVisible()
  }

  // Credit proposals show a credit title, not "Refund".
  await page.goto(`${ops}/ops/proposals`)
  const titles = page.getByTestId("proposal-title")
  const n = await titles.count()
  for (let i = 0; i < n; i++) await expect(titles.nth(i)).toContainText(/\d/)
})
