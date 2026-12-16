---
id: FND-03-T01
title: Dockerfiles and GHCR pipeline
story: FND-03
epic: fnd
status: todo
---

# FND-03-T01 — Dockerfiles and GHCR pipeline

## Spec

- ../../docs/05-architecture.md §9

## Possible

- `deploy/docker/Dockerfile.api`
- `deploy/docker/Dockerfile.shop`
- `deploy/docker/Dockerfile.backoffice`
- `.github/workflows/docker.yml`

## Do

1. Multi-stage builds with `turbo prune`; Next.js `output: standalone`; non-root user; healthchecks.
2. docker.yml: build, push `pr-<n>` and `:main`, compose smoke, then OIDC notify on main (copy the onchain-invoice pattern).

## Tests

Compose smoke job in CI.

## Done when

Three images on GHCR; smoke green.
