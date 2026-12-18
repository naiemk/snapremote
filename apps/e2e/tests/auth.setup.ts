import { test as setup, expect, type Page } from "@playwright/test"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"
import { admin, adminState, email, hasStaffCreds, ops, opsState, password, secret, totp } from "./helpers/staff.js"

// Signs staff in ONCE per host (the auth rate limit trips on per-test sign-ins) and saves the session as storageState.
// Specs reuse it via test.use({ storageState }). Without creds an empty state is written and the specs skip as before.

const EMPTY = JSON.stringify({ cookies: [], origins: [] })
const step = () => Math.floor(Date.now() / 30000)

async function signedIn(page: Page, base: string) {
  await page.goto(`${base}/sign-in`)
  // A shared cookie domain means the other host's session is already valid and /sign-in redirects away.
  return !(await page.locator('input[name="email"]').isVisible({ timeout: 3000 }).catch(() => false))
}

async function signIn(page: Page, base: string, notStep?: number) {
  await page.locator('input[name="email"]').fill(email!)
  await page.locator('input[name="password"]').fill(password!)
  await page.locator('button[type="submit"]').click()
  // The same TOTP code must not be used twice in one 30 s window.
  if (notStep !== undefined && step() === notStep) await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500)
  await page.locator('input[name="code"]').fill(totp(secret!))
  await page.locator('button[type="submit"]').click()
  await expect(page.getByTestId("staff-email")).toBeAttached() // hidden below sm
}

setup("staff session", async ({ browser }) => {
  setup.setTimeout(120_000)
  for (const f of [opsState, adminState]) mkdirSync(dirname(f), { recursive: true })
  if (!hasStaffCreds) {
    writeFileSync(opsState, EMPTY)
    writeFileSync(adminState, EMPTY)
    return
  }
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(`${ops}/sign-in`)
  await signIn(page, ops)
  const usedStep = step()
  await ctx.storageState({ path: opsState })

  if (!(await signedIn(page, admin))) {
    await signIn(page, admin, usedStep)
  }
  await ctx.storageState({ path: adminState })
  await ctx.close()
})
