---
id: FND-03-T02
title: vibed-infra templates, package.sh and drift check
story: FND-03
epic: fnd
status: todo
---

# FND-03-T02 — vibed-infra templates, package.sh and drift check

## Spec

- ../../docs/05-architecture.md §9
- onchain-invoice deploy/README.md, deploy/tctest/templates/*

## Possible

- `deploy/srtest/templates/*.y*ml`
- `deploy/srmain/templates/*.y*ml`
- `deploy/docker-compose.workers.yml`
- `deploy/package.sh`
- `deploy/README.md`

## Do

1. Copy the four-YAML structure from onchain-invoice; set product names `srtest` / `srmain`, container names `{product}-api` / `{product}-ui`.
2. Nodes overlay: worker (same api image, worker command), postgres, minio, imgproxy, backoffice.
3. Spike D-12: route `ops.<host>` to the backoffice container via `gateway.sites[]`. If unsupported, fall back to `/ops` on the shop host and record the result in decisions.md.
4. `package.sh` writes `deploy/<product>/dist/`; CI step re-runs it and `git diff --exit-code`.
5. README: install commands (wget installers), `.env` keys, first-run steps.

## Tests

CI drift check; YAML assertions test (hosts, images, health paths).

## Done when

Staging reachable over TLS on all three hosts; D-12 recorded.
