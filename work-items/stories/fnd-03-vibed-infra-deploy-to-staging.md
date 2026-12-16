# FND-03: vibed-infra deploy to staging

Status: todo · Milestone: M0 · Epic: [FND](../epics/e00-fnd.md)

As the operator, I merge to `main` and `srtest` updates itself; shop, back office and api are served over TLS by the host gateway.

## Acceptance criteria

- `deploy/srtest/templates/` holds the four YAMLs (vibed-infra 0.9.x), modelled on onchain-invoice `deploy/tctest`.
- `deploy/package.sh` builds the committed `dist/`; CI fails on drift.
- Images `snapremote-api`, `snapremote-shop`, `snapremote-backoffice` pushed to GHCR (`pr-<n>`, `:main`).
- `notify-vps-pull.py` with OIDC (`id-token: write`) pings the update agent on `main`.
- Gateway sites: shop host, ops host, api host (`/api`, `/mcp`, `/hooks`). D-12 decided and documented.
- Worker, postgres, minio and imgproxy run through the nodes overlay compose.

## Decisions

D-12, D-13 — see [decisions](../../docs/decisions.md).

## Tasks

- [FND-03-T01](../tasks/fnd-03-t01-dockerfiles-and-ghcr-pipeline.md): Dockerfiles and GHCR pipeline
- [FND-03-T02](../tasks/fnd-03-t02-vibed-infra-templates-package-sh-and-dri.md): vibed-infra templates, package.sh and drift check
- [FND-03-T03](../tasks/fnd-03-t03-backups-and-restore-drill.md): Backups and restore drill

## Tests

- CI compose smoke: api health, shop renders, back office renders.
