import { test, expect, type Page } from "@playwright/test"
import { buyPaidOrder, SHOP } from "./helpers/checkout.js"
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

// Support inbox: a buyer reports a problem on a delivery (360 px), an operator replies and resolves it with a credit.
// The credit is a refund through the payments service (needs care:refund; ops is capped, admin is not).
test("buyer reports a problem and ops resolves it with a credit", async ({ page, browser }) => {
  test.setTimeout(180_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  const buyer = await browser.newContext({ viewport: { width: 360, height: 780 } })
  const bp = await buyer.newPage()
  const bought = await buyPaidOrder(bp, buyer.request)
  skipOrFail("skip" in bought, "skip" in bought ? bought.skip : "")
  if ("skip" in bought) return

  await bp.goto(`${SHOP}/orders/${bought.orderId}`)
  await bp.getByTestId("report-problem").first().click()
  await bp.getByTestId("report-category").selectOption("damaged")
  const text = `e2e damaged ${Date.now()}`
  await bp.getByTestId("report-message").fill(text)
  await bp.getByTestId("report-submit").click()
  await expect(bp.getByTestId("issue-thread")).toContainText(text, { timeout: 20_000 })
  await expect(bp.getByTestId("issue-thread")).toContainText("Open")
  const issueId = new URL(bp.url()).searchParams.get("issue")!

  await signIn(page, ops)
  await page.goto(`${ops}/ops/care/${issueId}`)
  skipOrFail(/forbidden/.test(page.url()), "staff account lacks care:read")
  if (/forbidden/.test(page.url())) return
  await expect(page.getByText(text)).toBeVisible()
  const resolve = page.locator("form").filter({ has: page.locator('select[name="resolution"]') })
  skipOrFail((await resolve.count()) === 0, "staff account lacks care:refund")
  if ((await resolve.count()) === 0) return
  page.on("dialog", (d) => d.accept())
  await resolve.locator('input[name="amount"]').fill("1.00")
  await resolve.locator('input[name="note"]').fill("e2e credit")
  await resolve.locator('textarea[name="buyerMessage"]').fill("We have credited you.")
  await resolve.locator('button[type="submit"]').click()
  await expect(page.getByText("We have credited you.")).toBeVisible({ timeout: 20_000 })

  await bp.reload()
  await expect(bp.getByTestId("issue-thread")).toContainText("Resolved", { timeout: 20_000 })
  await expect(bp.getByTestId("issue-thread")).toContainText("We have credited you.")
  await buyer.close()
})
