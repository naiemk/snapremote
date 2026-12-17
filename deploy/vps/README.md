# Dev box (ovh-vps)

Lives in `~/services/snapremote` on the VPS. Images come from GHCR (`:main`, built by CI).

- `compose.yml`: postgres, api (+worker), shop, backoffice; joins the shared `vps-edge` network.
- `.env` (server only, never committed): `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `PUBLIC_BASE_URL`,
  `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, later `PAYPAL_CLIENT_ID`/`PAYPAL_CLIENT_SECRET`.
- `deploy.sh`: pull, up, wait for api health, print memory.
- `backup.sh`: nightly `pg_dump` (keeps 7) into `backups/`.
- `sites.conf`: copied to `~/services/gateway/apps/snapremote/sites.conf`; then `~/services/gateway/setup-tls.sh`
  reissues the SAN cert and reloads the gateway.

Hosts: `https://{shop,admin,ops,api}.snapremote.57-131-150-182.sslip.io`.
E2E against it: `E2E_DOMAIN=snapremote.57-131-150-182.sslip.io pnpm --dir apps/e2e exec playwright test`.
