---
id: ID-01-T01
title: Better Auth for buyers
story: ID-01
epic: id
status: todo
---

# ID-01-T01 — Better Auth for buyers

## Spec

- ../../docs/05-architecture.md §7

## Possible

- `apps/api/src/modules/identity/*`
- `apps/shop/src/app/(auth)/*`

## Do

1. Better Auth server in api; email OTP via the email adapter (mailpit locally).
2. Shop sign-in sheet (Vaul) with OTP input; passkey enrol prompt.
3. Buyer profile table and endpoints.

## Tests

E2E with mailpit; unit tests for OTP rate limit.

## Done when

A buyer can sign up and sign in on staging.
