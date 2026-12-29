import { defineConfig } from "@playwright/test"

// Landing spec only. Two `next start` servers on the built shop, both treating "localhost" as the root host:
// 3200 has no WHATSAPP_NUMBER, 3201 has one. Build the shop first (`pnpm --dir ../shop build`).
const base = { LANDING_HOST: "localhost", APP_URL: "https://app.example.test", CONTACT_EMAIL: "support@khonevadeh.com", API_URL: "http://127.0.0.1:9" }
export default defineConfig({
  testDir: "tests",
  testMatch: /landing\.spec\.ts/,
  timeout: 45_000,
  reporter: "list",
  workers: 2,
  webServer: [
    { command: "../shop/node_modules/.bin/next start ../shop -p 3200", url: "http://localhost:3200/healthz", reuseExistingServer: true, timeout: 60_000, env: base },
    { command: "../shop/node_modules/.bin/next start ../shop -p 3201", url: "http://localhost:3201/healthz", reuseExistingServer: true, timeout: 60_000, env: { ...base, WHATSAPP_NUMBER: "+46 70 123 45 67" } },
  ],
})
