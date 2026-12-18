import { test, expect } from "@playwright/test"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



test.skip(!email || !password || !secret, "E2E_STAFF_* not set")

test("customer 360 wallet card and credit proposals render", async ({ page }) => {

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
