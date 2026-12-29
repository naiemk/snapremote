# Dev box (ovh-vps)

Lives in `~/services/snapremote` on the VPS. Images come from GHCR (`:main`, built by CI).

- `compose.yml`: postgres, api (+worker), shop, backoffice; joins the shared `vps-edge` network.
- `.env` (server only, never committed): `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `PUBLIC_BASE_URL`,
  `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`,
  `PAYPAL_WEBHOOK_ID` (all three required unless the fake rail is enabled, see below),
  `PAYPAL_ENV` (`sandbox` default, or `live`), optional `PAYPAL_RETURN_URL`/`PAYPAL_CANCEL_URL`.
  Register `POST <api>/v1/webhooks/paypal` in the PayPal app with the events PAYMENT.CAPTURE.COMPLETED/REFUNDED/REVERSED/DENIED
  and PAYMENT.REFUND.COMPLETED/FAILED, and copy the webhook id into `PAYPAL_WEBHOOK_ID`.
  Optional Web Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (e.g. `mailto:ops@example.com`); generate with
  `npx web-push generate-vapid-keys`. All three must be set or push is disabled (email is unaffected).
- Dev-box security vars (also in `.env`):
  - `DEV_MAILBOX_TOKEN` (32+ chars, required because compose sets `DEV_MAILBOX=1`): `GET /v1/dev/mailbox?email=` needs header
    `x-dev-mailbox-token`; e2e reads it from `E2E_DEV_MAILBOX_TOKEN` (same value).
  - `FAKE_RAILS` = `off` (default) | `allowlist` | `all` (`all` only on localhost). `allowlist` offers PayPal (default) and the fake
    rail, usable only by buyers in `FAKE_RAIL_EMAILS` (comma list of emails or `*@domain`, e.g. `*@e2e.example.com`).
    `/simulate` is limited to those buyers and to finance/admin staff.
  - `FAKE_WEBHOOK_SECRET` (32+ chars): required when `FAKE_RAILS` is not `off`.
  - `WALLET_TOPUP_MAX_MINOR` (default 50000): largest single top-up, in minor units of the wallet currency.
  - With `FAKE_RAILS=off` and no PayPal credentials the API refuses to start, even with `DEV_MODE=1`.
- `deploy.sh`: pull, up, wait for api health, print memory.
- `backup.sh`: nightly `pg_dump` (keeps 7) into `backups/`.
- `sites.conf`: copied to `~/services/gateway/apps/snapremote/sites.conf`; then `~/services/gateway/setup-tls.sh`
  reissues the SAN cert and reloads the gateway.

Hosts (2026-12-27): shop `https://khonevadeh.com`, `https://{admin,ops,api}.khonevadeh.com` (DNS at GoDaddy: A `@` and A `*` to the VPS).
`www.` and any other `*.khonevadeh.com` 301 to the root (other subdomains get a cert warning over https: the SAN cert has no wildcard).
The old `snapremote.`/`sr-admin.`/`sr-ops.trustless-commerce.com` hosts 301 to the new ones; `sr-api.trustless-commerce.com` still proxies
(old media URLs, PayPal webhook until it is moved). `https://{shop,admin,ops,api}.snapremote.57-131-150-182.sslip.io` stay as the e2e hosts. The public hosts are set in the server `.env`: `PUBLIC_BASE_URL` (api), `PUBLIC_API_URL`, `TRUSTED_ORIGINS`, `SHOP_BASE_URL`,
`CARE_EVIDENCE_HOSTS` (older api hosts whose media URLs stay valid as care evidence).
Landing host split (shop container env): `LANDING_HOST` (root host, default khonevadeh.com), `APP_URL` (default https://app.khonevadeh.com), `CONTACT_EMAIL`, `WHATSAPP_NUMBER` (digits, unset = coming-soon page). The root host serves only `/`, `/request`, `/contact`; every other path 308-redirects to `APP_URL`. Set `SHOP_BASE_URL=$APP_URL` and add both hosts to `TRUSTED_ORIGINS`.
E2E against it: `E2E_DOMAIN=snapremote.57-131-150-182.sslip.io pnpm --dir apps/e2e exec playwright test`.

Mail: `SMTP_URL=direct://` delivers straight to each recipient's MX from the VPS (port 25), signed with DKIM
(`SMTP_DKIM_DOMAIN`, `SMTP_DKIM_SELECTOR`, `SMTP_DKIM_KEY_PATH=/run/sr-secrets/<key>.pem`, key file in `./secrets/`).
`SMTP_HELO` should match the IP's reverse DNS. Addresses at reserved test domains (`*.example.com`, `.test`, …) never
leave the box; they land in the dev mailbox, so e2e keeps working.
