import { test, expect } from "@playwright/test"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



test.skip(!email || !password || !secret, "E2E_STAFF_* not set")

test("ops placement: vendor directory, suggested vendor, Persian message, place", async ({ page }) => {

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
