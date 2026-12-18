import { test, expect, type Page } from "@playwright/test"
import { buyPaidOrder } from "./helpers/checkout.js"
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

const REQUIRE = process.env.E2E_REQUIRE === "1"
/** Skip, or fail when E2E_REQUIRE=1 (CI against a prepared box must not pass by skipping). */
function skipOrFail(cond: boolean, why: string) {
  if (!cond) return
  if (REQUIRE) throw new Error(`E2E_REQUIRE=1 but: ${why}`)
  test.skip(true, why)
}

async function signIn(page: Page, base: string) {
  await page.goto(`${base}/sign-in`)
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeAttached() // hidden below sm
}

// Money path: partially refund a paid order from the ops order page, then check the ledger on the admin finance page.
// The refund form needs payments:refund and the ledger needs ledger:read (finance/admin roles; ops-only has neither).
// Without a paid order on the box, one is bought through the checkout flow (fake rail).
test("operator refunds part of a paid order and finance sees a balanced ledger", async ({ page, browser }) => {
  test.setTimeout(180_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  await signIn(page, ops)

  // Find a paid order with a refund form; otherwise buy one.
  const formOf = () => page.locator("form").filter({ has: page.locator('input[name="paymentId"]') }).first()
  await page.goto(`${ops}/ops/orders?state=paid`)
  const links = await page.locator('a[href^="/ops/orders/"]').evaluateAll((els) => els.map((e) => e.getAttribute("href")!))
  let found = false
  for (const href of links.slice(0, 10)) {
    await page.goto(`${ops}${href}`)
    await expect(page.getByTestId("payments-error")).toHaveCount(0)
    if ((await formOf().count()) > 0) {
      found = true
      break
    }
  }
  if (!found) {
    const buyer = await browser.newContext({ viewport: { width: 360, height: 780 } })
    const bought = await buyPaidOrder(await buyer.newPage(), buyer.request)
    await buyer.close()
    skipOrFail("skip" in bought, "skip" in bought ? bought.skip : "")
    if ("skip" in bought) return
    await page.goto(`${ops}/ops/orders/${bought.orderId}`)
    await expect(page.getByTestId("payments-error")).toHaveCount(0)
  }
  skipOrFail((await formOf().count()) === 0, "no refund form: staff account lacks payments:refund")

  const form = formOf()
  const row = page.getByTestId("payment-row").filter({ has: form })
  const currency = (await row.getAttribute("data-currency"))!
  const knownRefunds = new Set(await row.getByTestId("refund-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-refund-id"))))
  const before = (await row.getByTestId("payment-refunded").textContent()) ?? ""
  await form.locator('input[name="amount"]').fill("1.00")
  await form.locator('input[name="reason"]').fill("e2e partial refund")
  await form.locator('button[type="submit"]').click()
  await expect(row.getByTestId("payment-refunded")).not.toHaveText(before, { timeout: 20_000 })
  await expect(row.getByTestId("refund-row")).toHaveCount(knownRefunds.size + 1, { timeout: 20_000 })
  const refundId = (await row.getByTestId("refund-row").evaluateAll((els, known) => els.map((e) => e.getAttribute("data-refund-id")!).find((id) => !known.includes(id)), [...knownRefunds] as string[]))!
  expect(refundId).toBeTruthy()

  // Ledger: separate host, separate session.
  const ctx = await browser.newContext()
  const fin = await ctx.newPage()
  await signIn(fin, admin)
  await fin.goto(`${admin}/admin/finance`)
  skipOrFail(/forbidden/.test(fin.url()), "staff account lacks ledger:read; ledger half skipped")
  if (/forbidden/.test(fin.url())) return
  await expect(fin.getByTestId("tb-currency").first()).toBeVisible()
  const badges = await fin.getByTestId("tb-badge").all()
  expect(badges.length).toBeGreaterThan(0)
  for (const b of badges) await expect(b).toHaveAttribute("data-state", "balanced")

  // The refund payout posts Cr 1005 (processor balance); its statement must carry this refund.
  const succeeded = (await row.locator(`[data-refund-id="${refundId}"]`).getAttribute("data-state")) === "succeeded"
  if (succeeded) {
    await fin.goto(`${admin}/admin/finance/1005?currency=${currency}`)
    await expect(fin.locator(`tr[data-source-id="${refundId}"]`)).toBeVisible()
  }
  await ctx.close()
})

// CFO daily view: reachable from /admin/finance, renders for a date range, and an empty far-past range shows the empty state.
test("finance opens the CFO daily view and changes the date range", async ({ page }) => {
  test.setTimeout(120_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  await signIn(page, admin)
  await page.goto(`${admin}/admin/finance`)
  skipOrFail(/forbidden/.test(page.url()), "staff account lacks ledger:read")
  if (/forbidden/.test(page.url())) return
  await page.getByTestId("cfo-daily-link").click()
  await expect(page).toHaveURL(/\/admin\/finance\/daily/)
  await expect(page.getByTestId("cfo-range")).toBeVisible()
  await expect(page.getByTestId("cfo-pending")).toBeVisible()
  await page.locator('input[name="from"]').fill("2000-01-01")
  await page.locator('input[name="to"]').fill("2000-01-31")
  await page.getByTestId("cfo-range").locator('button[type="submit"]').click()
  await expect(page).toHaveURL(/from=2000-01-01&to=2000-01-31/)
  await expect(page.getByTestId("cfo-empty")).toBeVisible()
})
