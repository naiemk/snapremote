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

test("staff sign-in, claim, advance, POD, delivered", async ({ page }) => {
  await page.goto(`${ops}/sign-in`)
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeAttached() // hidden below sm; present when signed in

  // Only unclaimed paid deliveries; earlier runs leave delivered/cancelled ones on the board.
  await page.goto(`${ops}/?taskState=open`)
  await page.getByTestId("queue-row").first().click()
  const card = page.getByTestId("delivery-card").first()
  await card.getByRole("button", { name: /claim|ta$/i }).first().click()
  // Forward path only (to_place → placed_with_vendor → out_for_delivery); never pick by index, it can be "cancelled".
  for (const to of ["placed_with_vendor", "out_for_delivery"]) {
    await card.locator('select[name="to"]').selectOption(to)
    await card.getByRole("button", { name: /advance|move/i }).first().click()
    await expect(card.getByTestId("delivery-state")).toContainText(to === "out_for_delivery" ? /out for delivery/i : /placed/i)
  }
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64")
  await card.locator('input[type="file"]').setInputFiles({ name: "pod.png", mimeType: "image/png", buffer: png })
  await card.getByRole("button", { name: /attach/i }).click()
  await expect(card.getByTestId("pod-attached")).toBeVisible()
  await card.locator('select[name="to"]').selectOption("delivered")
  await card.getByRole("button", { name: /advance|move/i }).first().click()
  await expect(card.getByTestId("delivery-state")).toContainText(/delivered/i)
})
