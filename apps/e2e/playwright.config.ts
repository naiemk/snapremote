import { defineConfig } from "@playwright/test"

// Runs against production builds (`next start`); build both apps first.
export default defineConfig({
  testDir: "tests",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: { viewport: { width: 360, height: 740 } },
  // Staff sign in once in the setup project; specs load the saved session through test.use({ storageState }).
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "e2e", testIgnore: [/auth\.setup\.ts/, /landing\.spec\.ts/], dependencies: ["setup"] },
  ],
  // Against a deployed box (E2E_DOMAIN set) nothing is started locally.
  webServer: process.env.E2E_DOMAIN ? undefined : [
    { command: "pnpm --dir ../shop start", url: "http://localhost:3100/healthz", reuseExistingServer: !process.env.CI, timeout: 60_000 },
    { command: "pnpm --dir ../backoffice start", url: "http://localhost:3101/healthz", reuseExistingServer: !process.env.CI, timeout: 60_000 },
  ],
})
