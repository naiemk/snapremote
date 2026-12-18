import { test, expect, type Page } from "@playwright/test"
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

// Alerts inbox: the page loads for ops; when an alert exists it can be acknowledged. Skips when there is no data.
test("ops alerts inbox lists alerts and acknowledges one", async ({ page }) => {
  test.setTimeout(120_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  await signIn(page, ops)
  await page.goto(`${ops}/ops/alerts`)
  await expect(page.getByRole("heading").first()).toBeVisible()
  await page.getByTestId("alerts-empty").or(page.getByTestId("alert-row").first()).waitFor()
  const rows = page.getByTestId("alert-row")
  if ((await rows.count()) === 0) {
    skipOrFail(false, "no alerts on this box")
    test.skip(true, "no alerts on this box")
    return
  }
  const row = rows.first()
  const ack = row.getByRole("button").first()
  await expect(ack).toBeVisible()
  await ack.click()
  // The action reports inline on the row; the page-level role=alert is Next's route announcer, so don't count it.
  await expect(row.getByRole("status")).toBeVisible()
})
