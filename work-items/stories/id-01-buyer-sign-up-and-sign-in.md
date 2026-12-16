# ID-01: Buyer sign-up and sign-in

Status: todo · Milestone: M0 · Epic: [ID](../epics/e02-id.md)

As a buyer abroad, I sign in with a one-time code to my email and stay signed in on my phone.

## Acceptance criteria

- Better Auth with email OTP; optional passkey registration after first sign-in.
- Profile: name, country, preferred currency (USD in M1), locale.
- Rate limits and lockout on OTP; sessions 30 days, rotated.

## Decisions

D-06 — see [decisions](../../docs/decisions.md).

## Tasks

- [ID-01-T01](../tasks/id-01-t01-better-auth-for-buyers.md): Better Auth for buyers

## Tests

- E2E: sign-up, sign-out, sign-in with mailpit OTP.
