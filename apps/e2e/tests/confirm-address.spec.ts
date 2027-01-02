import { expect, test } from "@playwright/test"

const D = process.env.E2E_DOMAIN
const SHOP = D ? `https://shop.${D}` : "http://localhost:3100"
const TOKEN = "t".repeat(43)

// The API is mocked at the browser so this spec exercises the public confirm page without a backend or a real token.
const PAGE = { recipientName: "Sara", countryCode: "IR", fields: { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" }, lat: 35.7, lng: 51.4, mapPin: "recommended", expiresAt: "2030-01-01T00:00:00.000Z" }

for (const lang of ["en", "fa"] as const) {
  test(`confirm-address page at 360px in ${lang}: confirm as is`, async ({ page }) => {
    let submitted: unknown = null
    await page.route("**/v1/confirm/lookup", (r) => r.fulfill({ json: PAGE }))
    await page.route("**/v1/confirm", async (r) => {
      submitted = r.request().postDataJSON()
      await r.fulfill({ json: { confirmed: true, addressId: "00000000-0000-4000-8000-000000000000", corrected: false } })
    })
    await page.route("**/v1/tiles/**", (r) => r.abort())
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto(`${SHOP}/confirm/${TOKEN}?lang=${lang}`)
    await expect(page.locator("html")).toHaveAttribute("dir", lang === "fa" ? "rtl" : "ltr")
    await expect(page.getByRole("application")).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
    await page.getByTestId("confirm-ok").click()
    await expect(page.getByRole("status")).toBeVisible()
    expect(submitted).toEqual({ token: TOKEN })
  })
}

test("confirm-address page shows the invalid state for an unknown link", async ({ page }) => {
  await page.route("**/v1/confirm/lookup", (r) => r.fulfill({ status: 404, json: { code: "not_found", title: "Not Found", status: 404 } }))
  await page.goto(`${SHOP}/confirm/${TOKEN}?lang=en`)
  await expect(page.getByText("not valid or was already used")).toBeVisible()
})
