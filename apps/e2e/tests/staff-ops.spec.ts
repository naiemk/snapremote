import { test, expect } from "@playwright/test"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



test.skip(!email || !password || !secret, "E2E_STAFF_* not set")

test("staff sign-in, claim, advance, POD, delivered", async ({ page }) => {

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
