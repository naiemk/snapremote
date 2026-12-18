import { test, expect, type Page } from "@playwright/test"
import { createHmac } from "node:crypto"

const email = process.env.E2E_STAFF_EMAIL
const password = process.env.E2E_STAFF_PASSWORD
const secret = process.env.E2E_STAFF_TOTP_SECRET
const D = process.env.E2E_DOMAIN
const ops = D ? `https://ops.${D}` : "http://ops.localhost:3101"
const admin = D ? `https://admin.${D}` : "http://admin.localhost:3101"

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

async function signIn(page: Page, base: string) {
  await page.goto(`${base}/sign-in`)
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeVisible()
}

// Money path: partially refund a paid order from the ops order page, then read the ledger on the admin finance page.
// The refund form needs payments:refund (finance/admin roles). An ops-only account sees the payments card but no form, so the test skips.
// The ledger part needs ledger:read; without it /admin/finance redirects to /forbidden and that half is skipped.
test("operator refunds part of a paid order and finance sees a balanced ledger", async ({ page, browser }) => {
  test.setTimeout(120_000)
  await signIn(page, ops)

  // Find a paid order with a refundable payment.
  await page.goto(`${ops}/ops/orders?state=paid`)
  const rows = page.locator('a[href^="/ops/orders/"]')
  test.skip((await rows.count()) === 0, "no paid order on the dev box")
  const links = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("href")!))
  let form = page.locator("form").filter({ has: page.locator('input[name="paymentId"]') }).first()
  for (const href of links.slice(0, 10)) {
    await page.goto(`${ops}${href}`)
    form = page.locator("form").filter({ has: page.locator('input[name="paymentId"]') }).first()
    if ((await form.count()) > 0) break
  }
  test.skip((await form.count()) === 0, "no refundable payment, or the staff account lacks payments:refund")

  const row = page.getByTestId("payment-row").filter({ has: form })
  const before = (await row.getByTestId("payment-refunded").textContent()) ?? ""
  await form.locator('input[name="amount"]').fill("1.00")
  await form.locator('input[name="reason"]').fill("e2e partial refund")
  await form.getByRole("button", { name: /refund|återbetala/i }).click()
  await expect(form.getByRole("status")).toContainText(/refund/i, { timeout: 20_000 })
  await expect(row.getByTestId("payment-refunded")).not.toHaveText(before, { timeout: 20_000 })

  // Ledger: separate host, separate session.
  const ctx = await browser.newContext()
  const fin = await ctx.newPage()
  await signIn(fin, admin)
  await fin.goto(`${admin}/admin/finance`)
  test.skip(/forbidden/.test(fin.url()), "staff account lacks ledger:read; ledger half skipped")
  const cards = fin.getByTestId("tb-currency")
  await expect(cards.first()).toBeVisible()
  for (const badge of await fin.getByTestId("tb-badge").all()) await expect(badge).toHaveText(/^balanced$|i balans|dengeli|متوازن/i)
  await cards.first().locator("tbody a").first().click()
  await expect(fin.getByTestId("closing")).toBeVisible()
  await ctx.close()
})
