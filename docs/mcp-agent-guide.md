# SnapRemote MCP agent guide

One guide for an outside agent (ChatGPT, Claude, any MCP client) that runs the business through the API. Every API route is an MCP tool,
generated from the same registry, so anything a human does in the backoffice is a tool unless it is listed as human-only below.
Full tool list: [`mcp-tools.md`](./mcp-tools.md) (generated, see "Keeping the catalogue current").

## 1. Connect

- MCP URL: `https://<API_HOST>/mcp`. Today `<API_HOST>` is `api.khonevadeh.com` (the old `sr-api.trustless-commerce.com` still works); take the host from the operator.
- Transport: Streamable HTTP, stateless, POST only (JSON responses). `GET`/`DELETE /mcp` answer 405. There is no SSE endpoint.
- Auth: `Authorization: Bearer sr_...` on every request, or (for clients that cannot send headers, such as ChatGPT) the key in the path: `POST /mcp/k/sr_...` (section 2). A missing or invalid key is `401`. The key decides which tools exist: `tools/list` shows only what the key may call.
- Check the connection with the `whoami` tool: it returns the key's scopes.

### Get a key (a human does this once)

A human admin mints a scoped key with the `create_api_token` tool (or `POST /v1/admin/tokens`, signed in as admin). Never reuse one key for every job: mint one per agent role.

```json
{ "name": "ops agent", "scopes": ["orders:read", "orders:write", "fulfillment:read", "fulfillment:write"], "expiresAt": "2027-06-30T00:00:00Z" }
```

The plain key is shown once. Store it in a secret manager, never in chat, code or a prompt log. Revoke with `revoke_api_token`.

| Job | Scopes |
| --- | --- |
| Catalog and photos | `catalog:read`, `catalog:write`, `media:write` |
| Draft prices (a human publishes) | `pricing:read`, `pricing:propose` (+ catalog scopes) |
| Orders and fulfilment / POD | `orders:read`, `orders:write`, `fulfillment:read`, `fulfillment:write`, `vendors:read`, `vendors:write` |
| Substitutions, refunds, support | `care:read`, `care:write`, `customers:read`, `payments:read`, `payments:refund`, `orders:write` |
| Stores, areas, cities | `areas:read`, `areas:write`, `countries:read` |
| Emergency country stop | `countries:read`, `countries:disable` |
| Finance and CFO reports | `finance:read`, `ledger:read`, `ledger:write`, `reports:read`, `payments:read` |
| Alerts | `alerts:read`, `alerts:write` |
| Audit log | `audit:read` |
| Keys | `tokens:manage` |

A key can hold these scopes (human-only) only when a signed-in staff member with 2FA who holds them creates it in the backoffice (Admin, Staff & tokens), with an expiry of at most 90 days. A key created by another key never can, and the key stops using them if that staff member is archived, loses 2FA or loses the scope. A key holding any of them must be sent as a Bearer header, not in the `/mcp/k/` URL: `countries:write`, `payments:admin`, `care:refund`, `alerts:admin`, `ledger:close`, `compliance:review`, `compliance:admin`, `privacy:process`.

Some actions still need a signed-in human even if a key holds the scope: staff management (`staff:manage`), proposal decisions (`proposals:decide`), manual-entry approval (`ledger:approve`), accepting disputes (`disputes:decide`) and snoozing critical alerts.

### Connect Claude Code

```bash
claude mcp add --transport http snapremote https://<API_HOST>/mcp \
  --header "Authorization: Bearer $SNAPREMOTE_TOKEN"
```

## 2. ChatGPT setup

Status as of December 2026 (checked against OpenAI's developer-mode docs): ChatGPT developer mode / custom connectors speak Streamable HTTP and SSE, and offer three
authentication choices: OAuth (static client, Client ID Metadata Documents, or dynamic client registration), No authentication, or a mix of the two per tool.
The documented connector UI has no field for a static bearer header or API key.

SnapRemote closes that gap with a key in the URL: `https://<API_HOST>/mcp/k/<sr_key>`. ChatGPT connects with "No authentication", and the key in the path
does what the Bearer header does: same scopes, same expiry, same revocation. Other clients keep using `POST /mcp` with `Authorization: Bearer sr_...`.

Connect ChatGPT:
1. An admin mints a key for the job with `create_api_token` (or the admin console): give it only the scopes the job needs (section 1) and an expiry.
2. In ChatGPT: Settings, Connectors (Apps), Advanced, turn on Developer mode (on a workspace plan an admin must allow it), then Create connector.
3. Name it "SnapRemote", URL `https://<API_HOST>/mcp/k/<sr_key>`, Authentication "No authentication". Tick that you trust the connector, then Create.
4. In a chat, turn the connector on from the tools menu. Ask "who am I?" first: the `whoami` tool shows the key's name and scopes.

Rules for the URL key:
- The URL is the password. Do not paste it in chats, tickets, screenshots or shared ChatGPT projects. Anyone with the URL has the key's powers.
- The server and the gateway never log it: nginx logs `/mcp/k/` with the path redacted (`/mcp/k/[redacted]`, see `sr_mcp_redacted` in `deploy/vps/sites.conf`), and the API writes `/mcp/k/[redacted]` in its logs and error bodies.
- If it leaks, or when the person leaves, revoke it with `revoke_api_token` (or the admin console) and mint a new one. Revocation is immediate.
- Sending a Bearer header as well as a URL key is refused (400). Session cookies are ignored on `/mcp/k/`.
- A key that holds `tokens:manage` is refused in the URL (403 `scope_not_allowed_in_url`): mint the ChatGPT key without it. Every use is logged by key id, never by key.
- No trailing slash: `/mcp/k/<sr_key>/` is a 404.

| Item | Status |
| --- | --- |
| Transport | Works: Streamable HTTP, stateless, JSON responses. |
| Tool list and schemas | Works: JSON Schema for every tool. `readOnlyHint` is true for GET tools, so ChatGPT asks the user to confirm writes. About 230 tools is a lot of context: a narrowly scoped key keeps the list short. |
| Auth | Key in the URL ("No authentication" in ChatGPT). No OAuth yet: not needed for this setup. |
| `search` / `fetch` tools (deep research) | Not built. Ordinary tool use does not need them. |

## 3. Tools by area

See [`mcp-tools.md`](./mcp-tools.md): every tool with its method, path and required scope, grouped by area:
identity and keys; catalog, photos and search; pricing; countries; stores, areas and cities; orders; fulfilment and POD; payments and refunds;
customers and recipients; support inbox; proposals; subscriptions and wallet; CFO, finance, ledger and reports; alerts; staff and audit log; compliance; content.
The input fields of each tool are in its JSON Schema from `tools/list`. Tool names are stable `snake_case`.

### Keeping the catalogue current

`docs/mcp-tools.md` is generated from the route registry: `npx -y pnpm@9.15.9 gen:mcp-tools` (script: `scripts/gen-mcp-tools.ts`).
The API test `apps/api/test/mcp-catalogue.test.ts` fails when the file is stale, so CI catches a route added without regenerating.

### Analytics (scope `analytics:read`)

First-party, cookieless shop analytics (no cookies, no stored IP/UA; visitor hash rotates daily; 180-day retention). Read tools:
`analytics_overview`, `analytics_funnel` (pageview, product_view, add_to_cart, begin_checkout, order_placed, paid),
`analytics_top_pages`, `analytics_top_products`, `analytics_clicks` (top elements, up to 5000 click points, median page height and viewport width).
All take `range` (`today|7d|30d|90d|180d`) or explicit `from`/`to`, and optional `country`/`locale`. Grant `analytics:read` to an agent key to use them.
`track_events` is the public browser ingestion route, not an agent tool.

### Product requests

Buyers who cannot find a product (landing page, shop search, FAQ chatbot) and the public contact form land in one table. Read with `requests:read`, act with `requests:write` (admin and ops; agent keys may hold both).
- `product_request_summary`: top requested items, grouped by normalised name, with counts, countries and last seen (`from`/`to` filter). Start here to decide what to stock.
- `list_product_requests`: newest first; filters `status` (`new|reviewing|added|declined`), `country`, `source` (`landing|search|chatbot|contact|app`), `from`/`to`; `kind=contact` lists contact-form messages instead of product requests.
- `update_product_request`: set `status`, optional `note` and `linkedProductId` (the catalogue product that now answers the request). Audited.
Email and WhatsApp are PII: use them only to reply, and they are erased when the buyer's account is erased.

## 4. Key flows

Every write below is audited (actor = your key). Pass `idempotencyKey` (8-128 chars, the REST `Idempotency-Key` header) on money and creation tools that accept it; reuse the same key to retry safely.

### Upload a product with a photo, draft a price, human publishes

1. Photos: `import_media` (one) or `import_media_bulk` (see "Photos from ChatGPT" below) fetch the image and can attach it to a product in the same call. `upload_media` (base64, `media:write`) still works for tiny images. `list_media` finds existing ones.
2. `create_product` (names per locale, unit, category from `browse_categories`), then `create_variant` per size/pack.
3. `set_product_media` with the product id and the media id(s) in order.
4. `list_price_lists`; `create_price_list` with `copyFromPriceListId` set to the live list; `set_prices_bulk` on the draft (dry run first, then real).
5. Publish: if your key holds `pricing:publish` (the owner grants it per key), call `publish_price_list` with the draft list id once the owner has approved the prices; otherwise STOP and tell the human the draft list id so they publish it in the admin. Publishing makes the prices live in the shop at once.

### Photos from ChatGPT or URLs

- Attach the photos in the ChatGPT chat and ask, for example, "set these as the photos of SKU OIL-500 and OLIVE-1L". ChatGPT passes each attachment as a file object (`download_url`, `file_id`) because the tools declare `_meta["openai/fileParams"]`. Or give https image URLs instead of attachments.
- `import_media`: one image (`image` file object or `url`), optional `productId` or `sku` to attach (appended after the existing photos, at most 20 per product; `position` inserts at a slot), `alt` per locale.
- `import_media_bulk`: up to 50 items per call. Attached files go in the top-level `images` array and each item points at one with `imageIndex`; or an item carries its own `url`. Items are independent: the answer has one `{index, ok, media | error}` per item, so a bad item never fails the rest. `mode` per item: `append` (default) or `replace` (the product's current photos are detached, not deleted, and the imported ones take over in item order).
- Only https URLs that resolve to public addresses are fetched (no internal networks, max 3 redirects, 15 s, 10 MB, must decode as JPEG/PNG/WebP/GIF/AVIF). If ChatGPT sends only a file id, the tool answers `file_reference_unusable`: attach the file again or give a URL.
- Afterwards: `update_media` for alt text, `delete_media` to remove one, `set_product_media` to reorder or detach (pass the media ids in the wanted order).

### Take an order from paid to fulfilled (POD)

1. `list_ops_orders` (`state`, `deliveryFrom`/`deliveryTo`, `serviceAreaId`, `issue`), `get_ops_order` for detail. `list_fulfillment_queue` shows deliveries to work.
2. `claim_delivery`, then `suggest_vendor` and `draft_vendor_message`; `place_with_vendor`.
3. If an item is unavailable: `record_substitution`, or `propose_resolution` for a substitution/credit/refund that a human approves (`approve_proposal` is human-only).
4. `capture_receipt` (actual vendor cost), then `advance_delivery` through the delivery states until delivered; `attach_pod` with the proof-of-delivery photo. `issue_tracking_token` for a buyer tracking link.
5. `add_order_note` for anything the next person must know. `ops_cancel_order` cancels an order that is not yet fulfilled. `release_delivery` hands a claimed delivery back.

### Refund

1. `get_ops_order`, then `list_payments`/`get_payment` for the payment id and refundable amount.
2. `refund_payment` with `amountMinor` (integer, never above what is left) and a reason, with an `idempotencyKey`. Refunds are capped by the database and post a balanced ledger entry.
3. For care-driven refunds and credits use `propose_resolution`; a human decides it. Check `list_proposals`.

### Flip the Iran switch

1. `list_countries` shows `enabled` per country (IR is the Iran kill switch).
2. To stop Iran now: `disable_country` `{ "code": "IR", "reason": "why" }` (scope `countries:disable`). Effects: address confirm links are voided, new recipients/addresses and address edits for that country are blocked, new checkouts and payment of unpaid orders to it are refused, and an admin alert (`country_disabled`) is raised. It does NOT stop paid orders: they keep being fulfilled, and subscription cycle closing for that country is blocked. Cancel or refund individual orders yourself if needed. It is audited as `country.disable` and safe to repeat.
3. Turning a country back ON (`set_country_enabled`) is human-only (admin backoffice, Settings). Likewise the card-rail kill switch and the payments live-mode toggle (`get_live_mode` can be read; `set_live_mode` is human-only).
4. Verify with `list_audit_log` `{ "entityType": "country", "entityId": "IR" }`.

### Daily finance report

1. `get_cfo_daily_report` (what moved today), `get_cfo_dashboard` (position), `get_pnl_report` (period P&L), `get_daily_ops_report` (operations).
2. `get_trial_balance` must balance; `run_reconciliation` then `get_reconciliation_run` for payment-rail differences; `list_alerts` for open alerts (acknowledge with the alerts tools).
3. Adjustments: `propose_manual_entry`; a human approves it (`approve_manual_entry`) and closes periods (`close_period`).
4. `export_report` for CSV-style exports.

## 5. Rules

- Money is integer minor units (EUR cents: 12.50 is `1250`), never decimals or floats. `currency` must match the price list or payment.
- Retry writes only with the same `idempotencyKey`; a new key is a new action.
- Always a human (a key is refused even with the scope): staff management, approve/reject proposals, approve manual entries, accept disputes, snooze critical alerts. Also publish prices (unless the key holds `pricing:publish`). Other human-only scopes (live-mode gate, countries, payment rails, refunds, period close, compliance, privacy, alert rules) work only on a key a staff member created for themselves (see above). Prepare the work and hand the human the ids.
- The English site must not imply Iran: do not put Iran, Persian or Iranian wording into EN content, descriptions or sample data. Sample data follows language (EN American, SV Swedish, FA Iranian).
- No crypto: never mention crypto payments anywhere on the site; the rail stays off.
- Customer data is private: do not paste emails, addresses or phone numbers into content, notes visible to buyers, or logs outside the task.
- Never print or store keys in chat; if one leaks, ask a human to `revoke_api_token` it.

## 6. Errors

Over MCP a failed call returns `isError: true` and `structuredContent` `{ "status": 404, "code": "unknown_tool", "detail": "..." }` (also as JSON text).
Over REST the body is `application/problem+json`: `{ "type", "title", "status", "code", "detail", "instance" }`.

| Status / code | Meaning |
| --- | --- |
| 400 `validation_error` | Input failed schema validation; `detail` lists `path: message`. |
| 401 `unauthorized` | Missing, wrong, expired or revoked key. |
| 403 `forbidden` / `missing scope` | The key lacks the scope. For human-only actions: hand over to a human. |
| 404 `unknown_tool` / `not_found` | Tool not visible to this key, or no such record. |
| 409 | State conflict (ambiguous name, wrong state, archived list). Re-read and decide. |
| 422 | Business rule (currency mismatch, refund above refundable). |
| 500 `internal_error` | Server fault. Retry once with the same idempotency key, then report it. |

## Catalog tool details

| Tool | Scope | Purpose |
| --- | --- | --- |
| `find_products` | catalog:read | Search by name (any language), slug, SKU or variant label; returns variants with the shop price. |
| `edit_catalog_item` | catalog:write | Edit a product found by id, slug or exact name: names, descriptions, unit, variant labels, weights, SKUs, new variants. |
| `set_prices_bulk` | pricing:propose | Set up to 500 prices in one transaction, with a dry run. Drafts need pricing:propose; a published (live) list (`priceListId`, or `country` + `target: "live"`) also needs pricing:publish, and the change is live in the shop at once. |
| `create_price_list` | pricing:propose | Create a draft list; `copyFromPriceListId` starts it as a full copy of another list. |
| `list_products`, `get_product` | catalog:read | Admin listing and full product detail. |
| `list_price_lists` | catalog:read | Price lists and their ids/currencies. |
| `create_product`, `update_variant`, `create_variant`, `archive_variant` | catalog:write | Lower-level product and variant edits by id. |

Mutating calls are audited and accept an `Idempotency-Key`.

### Catalog examples

#### Find by a Persian name

`find_products` with `{ "q": "برنج", "country": "US" }`. The half-space (ZWNJ) is ignored, so "چرخ کرده" finds "چرخ‌کرده". Each product comes back with `variants[].price` (`null` if that variant is unpriced in the list the shop uses).

#### Rename and resize

```json
{
  "name": "گوشت گوسفندی",
  "patch": {
    "name": { "en": "Lamb leg, bone-in", "fa": "ران گوسفندی با استخوان" },
    "variants": [{ "currentLabel": "1 kg", "weightGrams": 1100 }],
    "addVariants": [{ "label": { "en": "2 kg", "fa": "۲ کیلوگرم" }, "weightGrams": 2000 }]
  }
}
```

Locales you leave out are kept. If two products share the name the call fails with 409; repeat with `id` or `slug`. Everything happens in one transaction with one audit row (before and after).

#### Prices: draft, bulk-set, human publishes

The shop reads published price lists only, and it uses ONE list per product: the best-ranked list (the country's own first, then global, newest first) that prices any active variant. There is no per-variant fallback, so a country list that lacks a variant hides it. Always start a draft as a copy of the live list.

1. `list_price_lists` to find the live list id and its currency.
2. `create_price_list` with `{ "name": "SE spring prices", "currency": "EUR", "countryCode": "SE", "copyFromPriceListId": "<live id>" }`. The draft has every live price.
3. `set_prices_bulk` on the draft, dry run first:

```json
{
  "priceListId": "<draft id>",
  "dryRun": true,
  "items": [
    { "sku": "RICE-5", "amountMinor": 4388, "currency": "EUR" },
    { "productSlug": "rice-irani", "variantLabel": "10 kg", "amountMinor": 8775, "currency": "EUR" }
  ]
}
```

Read `results` (old and new amounts, per-item `error`, `compareAtDropped` when the new price reached the "was" price and it was cleared), then send the same body with `"dryRun": false`. If any item cannot be resolved or is ambiguous, nothing is applied. `applied` counts only prices that changed.
4. The owner reviews the draft; then a key holding `pricing:publish` calls `publish_price_list`, or a human publishes it in the admin.

#### Changing live prices directly (keys holding `pricing:publish`)

A key holding `pricing:publish` may edit the published list the shop sells from (owner decision 2026-12-28): `set_prices_bulk`, `set_variant_price` and `remove_variant_price` all accept a published list id, and the change is live at once. Existing orders keep the price they were placed at. Always dry-run `set_prices_bulk` first.

With `country` instead of `priceListId`, `target` decides: `"draft"` (the default) writes to the newest draft list of that country (404 if none); `"live"` writes to the published list the shop uses for that country, e.g. `{ "country": "IR", "target": "live", "items": [...] }`. A live write by country only touches the country's own list: if the country is priced by a shared global list you get 409 `global_price_list`, and must pass that list's `priceListId` on purpose. A dry run always shows the published list. Without `pricing:publish`, writing to a published list returns 403; an archived list returns 409.

## Catalog money rules

- Amounts are integers in minor units (EUR cents): 12.50 EUR is `1250`. Never send decimals.
- `currency` must equal the price list's currency, otherwise the call fails with 422.
- Bulk edits on a draft change nothing the shop reads until a human publishes it. Always dry-run first.
