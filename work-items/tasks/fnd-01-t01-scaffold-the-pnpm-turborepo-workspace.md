---
id: FND-01-T01
title: Scaffold the pnpm + Turborepo workspace
story: FND-01
epic: fnd
status: todo
---

# FND-01-T01 — Scaffold the pnpm + Turborepo workspace

## Spec

- ../../docs/05-architecture.md §3

## Possible

- `package.json`
- `pnpm-workspace.yaml`
- `turbo.json`
- `packages/config/*`
- `.github/workflows/ci.yml`

## Do

1. `git init`; Node 22 via `.nvmrc`; pnpm via corepack.
2. Create the apps and packages folders from 05 §3 with empty `index.ts` and package.json files.
3. Shared `packages/config` with tsconfig base, eslint flat config, prettier, tailwind preset stub.
4. Add `dependency-cruiser` (or `eslint-plugin-boundaries`) rules: modules import only `modules/*/index.ts`.
5. CI workflow: install (cached), lint, typecheck, test.

## Tests

`ci.yml` green on an empty PR; a boundary-violation fixture fails lint.

## Done when

Root scripts work and CI is green.
