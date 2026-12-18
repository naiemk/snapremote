# Dev box (ovh-vps)

Lives in `~/services/snapremote` on the VPS. Images come from GHCR (`:main`, built by CI).

- `compose.yml`: postgres, api (+worker), shop, backoffice; joins the shared `vps-edge` network.
- `.env` (server only, never committed): `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `PUBLIC_BASE_URL`,
  `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`,
  `PAYPAL_WEBHOOK_ID` (all three required unless `DEV_MODE=1`; the fake payment rail only exists in dev mode),
  `PAYPAL_ENV` (`sandbox` default, or `live`), optional `PAYPAL_RETURN_URL`/`PAYPAL_CANCEL_URL`.
  Register `POST <api>/v1/webhooks/paypal` in the PayPal app with the events PAYMENT.CAPTURE.COMPLETED/REFUNDED/REVERSED/DENIED
  and PAYMENT.REFUND.COMPLETED/FAILED, and copy the webhook id into `PAYPAL_WEBHOOK_ID`.
  Optional Web Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (e.g. `mailto:ops@example.com`); generate with
  `npx web-push generate-vapid-keys`. All three must be set or push is disabled (email is unaffected).
- `deploy.sh`: pull, up, wait for api health, print memory.
- `backup.sh`: nightly `pg_dump` (keeps 7) into `backups/`.
- `sites.conf`: copied to `~/services/gateway/apps/snapremote/sites.conf`; then `~/services/gateway/setup-tls.sh`
  reissues the SAN cert and reloads the gateway.

Hosts: `https://{shop,admin,ops,api}.snapremote.57-131-150-182.sslip.io`.
E2E against it: `E2E_DOMAIN=snapremote.57-131-150-182.sslip.io pnpm --dir apps/e2e exec playwright test`.
