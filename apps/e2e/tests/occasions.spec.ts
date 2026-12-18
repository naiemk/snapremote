import { expect, test } from "@playwright/test"
import { SHOP } from "./helpers/checkout.js"

// Occasion landing pages and content pages. Tolerates an empty seed: nothing may be required to exist.
test.use({ viewport: { width: 360, height: 780 } })

const noOverflow = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)

for (const lang of ["en", "sv", "fa", "tr"] as const) {
  test(`home and unknown occasion render at 360px (${lang})`, async ({ page }) => {
    await page.goto(`${SHOP}/?lang=${lang}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    expect(await noOverflow(page)).toBe(true)
    const res = await page.goto(`${SHOP}/o/no-such-occasion?lang=${lang}`)
    expect(res?.status()).toBe(404)
    const res2 = await page.goto(`${SHOP}/i/no-such-page?lang=${lang}`)
    expect(res2?.status()).toBe(404)
  })
}

test("a scheduled occasion is hidden until its publish time (needs E2E_ADMIN_TOKEN)", async ({ request, page }) => {
  const token = process.env.E2E_ADMIN_TOKEN
  test.skip(!token, "E2E_ADMIN_TOKEN not set")
  const headers = { authorization: `Bearer ${token}` }
  const slug = `e2e-${Date.now()}`
  const future = new Date(Date.now() + 3600_000).toISOString()
  const created = await request.post(`${SHOP}/v1/admin/content-pages`, {
    headers: { ...headers, "idempotency-key": `e2e-${slug}` },
    data: { kind: "occasion", slug, title: { en: "E2E Occasion" }, status: "published", publishAt: future, heroEmoji: "🎉" },
  })
  test.skip(!created.ok(), "cannot create content page")
  const { id } = (await created.json()) as { id: string }
  try {
    expect((await page.goto(`${SHOP}/o/${slug}?lang=en`))?.status()).toBe(404)
    const live = await request.patch(`${SHOP}/v1/admin/content-pages/${id}`, {
      headers: { ...headers, "idempotency-key": `e2e-live-${slug}` },
      data: { publishAt: new Date(Date.now() - 60_000).toISOString() },
    })
    expect(live.ok()).toBe(true)
    await page.goto(`${SHOP}/o/${slug}?lang=en`)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("E2E Occasion")
    expect(await noOverflow(page)).toBe(true)
  } finally {
    await request.delete(`${SHOP}/v1/admin/content-pages/${id}`, { headers: { ...headers, "idempotency-key": `e2e-del-${slug}` } })
  }
})
