import { test, expect } from "@playwright/test"
import { email, ops, opsState, password, secret } from "./helpers/staff.js"

test.use({ storageState: opsState })



const REQUIRE = process.env.E2E_REQUIRE === "1"
/** Skip, or fail when E2E_REQUIRE=1 (CI against a prepared box must not pass by skipping). */
function skipOrFail(cond: boolean, why: string) {
  if (!cond) return
  if (REQUIRE) throw new Error(`E2E_REQUIRE=1 but: ${why}`)
  test.skip(true, why)
}

// Alerts inbox: the page loads for ops; an open alert can be acknowledged. Targets one alert by id (the list is shared with
// the background worker and earlier runs, so global counts are not stable). Skips when no open alert exists.
test("ops alerts inbox lists alerts and acknowledges one", async ({ page }) => {
  test.setTimeout(120_000)
  skipOrFail(!email || !password || !secret, "E2E_STAFF_* not set")
  await page.goto(`${ops}/ops/alerts?status=open`)
  await expect(page.getByRole("heading").first()).toBeVisible()
  const first = page.getByTestId("alert-row").first()
  await page.getByTestId("alerts-empty").or(first).waitFor()
  const id = (await first.getAttribute("data-alert-id", { timeout: 2_000 }).catch(() => null)) ?? ""
  if (!id) {
    skipOrFail(true, "no unacknowledged alert on this box")
    return
  }
  // The unfiltered list keeps the row after it is acknowledged, so its inline result stays visible.
  await page.goto(`${ops}/ops/alerts`)
  const row = page.locator(`[data-testid="alert-row"][data-alert-id="${id}"]`)
  await expect(row).toBeVisible()
  const ack = row.getByRole("button").first()
  await expect(ack).toBeVisible()
  await ack.click()
  // The action reports inline on the row; the page-level role=alert is Next's route announcer, so don't count it.
  await expect(row.getByRole("status")).toBeVisible()
  // The alert left the open list (unless it was acknowledged elsewhere meanwhile, which also removes it).
  await page.goto(`${ops}/ops/alerts?status=open`)
  await expect(page.locator(`[data-alert-id="${id}"]`)).toHaveCount(0)
})
