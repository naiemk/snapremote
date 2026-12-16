# 08 — Roadmap and epic map

Milestones are gated by **exit criteria**, not dates. The size estimates assume 1–2 engineers working with agents.

## Milestones

### M0 — Foundations (≈ 3–4 weeks)
A skeleton that deploys: a buyer can sign in on staging, see a seeded catalog in EN/FA, and a staff member can sign in to the back office. Nothing sells yet.

**Epics:** FND, DS, ID (+ the ledger skeleton in FIN-01, the compliance groundwork in CMP-01).
**Exit criteria:**
- [ ] `srtest` deployed through vibed-infra; push to `main` → staging updates via OIDC within 5 min
- [ ] Shop, back office and api healthy behind the gateway with TLS; Postgres backups run nightly and one restore was tested
- [ ] Storybook live with tokens, LTR + RTL; Lighthouse mobile ≥ 90 on the home page
- [ ] Buyer sign-in (email OTP) and staff sign-in with 2FA; roles enforced on one admin route
- [ ] Ledger: posting a balanced entry works; an unbalanced entry is rejected (tests)
- [ ] Counsel engaged on [02 §1](02-compliance-payments-fx.md); the legal review runs in parallel with the build (D-18)

### M1 — Feature-complete beta on `srtest` (≈ 8–10 weeks)
The whole flow works end to end in **Stripe test mode**: internal testers and friendly users place test orders, and fulfillers place real or dry-run vendor orders by hand. No real customer money moves until the gate below passes.

**Epics:** RCP, CAT, SHOP, CART, PAY (Stripe adapter in test mode + `fake` rail), PKG (one-off packages only), FUL (manual drop-ship: queue, placement, reconciliation, floats), NTF (email + SMS + tracking page), OPS (orders, fulfillment queue, vendor/fulfiller directory), MCP (catalog + media + read tools), FIN (posting rules, basic P&L), CMP (screening, attestations, limits).
**Exit criteria:**
- [ ] ≥ 100 test orders through the full flow; ≥ 20 dry-run placements with real vendors; paid→placed ≤ 4h; POD 100%
- [ ] One order with 3 deliveries to 3 recipients, each with its own gift message, paid in one payment
- [ ] An agent onboards ≥ 200 SKUs (EN/FA, photos) through MCP with human approval only
- [ ] Ledger reconciles to the Stripe test balance and the fulfiller floats daily with no unexplained differences for 2 weeks
- [ ] A fulfiller can work a full day with the connection to the VPS cut for 2h (offline fulfiller PWA: receipts + POD sync)

### ⛔ Pre-prod legal gate (D-18)
No live payments on `srmain` until all of these pass:
- [ ] Counsel opinion on [02 §1](02-compliance-payments-fx.md) (sanctions, entity, humanitarian-goods scope)
- [ ] Processor chosen and live account approved on a truthful application (D-19); kill switch tested
- [ ] Trademark check on the brand name (D-21)
- [ ] Fulfiller partner terms signed; float limits agreed

### M1.5 — Closed beta, Tehran (≈ 4 weeks)
30–50 invited buyers place real orders for real families. Exit: ≥ 100 delivered orders; on-time (promised day) ≥ 90%; accuracy ≥ 95%; cost overrun ≤ 5%; dispute rate < 0.5%.

### M2 — Public launch, Tehran + Karaj (≈ 8–12 weeks)
**Epics:** PKG (subscriptions, customisation, skip/pause), PAY (wallet, credits, saved-card subscriptions, crypto fallback rail), FUL (substitutions UX, more vendors and fulfillers), OPS (alerts, care tickets), MCP (orders, ops, reports, proposals), FIN (full CFO dashboard, period close), SHOP (referral, reviews), NTF (web push, preferences).
**Exit criteria:** subscriptions ≥ 50% of revenue; 8-week retention ≥ 45%; GM after FX ≥ 28%; contribution ≥ $4/order.

### M3 — Scale
More cities (Isfahan, Shiraz, Mashhad, Tabriz) with vendor coverage per city; vendor order APIs where they exist; native apps (Expo); corporate gifting; recipient thank-you loop; in-Iran edge mirror (if Q-09 says yes).

### M4 — Optimise
Vendor selection by cost/SLA, semi-automated placement, dynamic pricing rules, AI catalog upkeep, Meilisearch if needed.

## Epic map

| ID | Epic | M0 | M1 | M2 | M3+ | Docs |
|---|---|:-:|:-:|:-:|:-:|---|
| E00 FND | Foundations & deploy | ● | ◐ | | | [05](05-architecture.md) |
| E01 DS | Design system, brand, i18n/RTL | ● | ◐ | | | [04](04-design-system.md) |
| E02 ID | Identity, accounts, RBAC | ● | ◐ | ◐ | | [05 §7](05-architecture.md#7-security-and-roles) |
| E03 RCP | Recipients & addresses | | ● | | | [03](03-ux.md) F6 |
| E04 CAT | Catalog & media | | ● | ◐ | | [06 §2.5](06-backoffice-and-mcp.md) |
| E05 SHOP | Browse & search | | ● | ◐ | | [03](03-ux.md) |
| E06 CART | Cart, checkout, multi-delivery, gifting | | ● | | | [03](03-ux.md) F1 |
| E07 PAY | Payments (Stripe primary, crypto fallback), FX, wallet | | ● | ● | | [02](02-compliance-payments-fx.md) |
| E08 PKG | Packages & subscriptions | | ◐ | ● | | [01 §5](01-product.md) |
| E09 FUL | Manual drop-ship fulfillment (vendors, fulfillers, floats) | | ● | ● | ◐ | [06 §2.3](06-backoffice-and-mcp.md) |
| E10 NTF | Notifications & tracking | | ● | ◐ | | [03](03-ux.md) |
| E11 OPS | Back-office ops, care, alerts | | ● | ● | | [06](06-backoffice-and-mcp.md) |
| E12 MCP | Agent automation | | ● | ● | ◐ | [06 §4](06-backoffice-and-mcp.md#4-mcp-server) |
| E13 FIN | Ledger & CFO | ◐ | ● | ● | | [07](07-finance.md) |
| E15 CMP | Compliance & trust | ◐ | ● | ◐ | | [02](02-compliance-payments-fx.md) |

● main work · ◐ partial. (E14 is kept free for native apps, M3.)

## Critical path for M1

```
FND-01 repo ─▶ FND-02 api skeleton ─▶ FND-03 deploy ─┐
DS-01 tokens ─▶ DS-02 components ─────────────────────┤
ID-01 buyer auth ─▶ ID-02 staff auth/RBAC ────────────┤
                                                      ▼
CAT-01 model ─▶ CAT-03 MCP onboarding ─▶ SHOP-01 browse ─▶ CART-01..04 ─▶ PAY-01 Stripe ─▶ FUL-02 queue ─▶ gate ─▶ beta
RCP-01 recipients ─────────────────────────────────────▲               FIN-02 posting rules ──▲
```

The single biggest schedule risk is not engineering: it is the **pre-prod gate** — the counsel opinion and a live processor account. Start both in week 1, in parallel with the build.
