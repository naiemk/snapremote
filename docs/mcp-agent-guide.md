# MCP agent guide: managing the catalog

SnapRemote exposes every API route as an MCP tool. This guide covers the catalog tools.

- MCP URL: `https://sr-api.trustless-commerce.com/mcp` (streamable HTTP)
- Auth header: `Authorization: Bearer sr_...`

## Get a token

An admin mints a token with the `create_api_token` tool (or `POST /v1/admin/api-tokens`):

```json
{ "name": "catalog agent", "scopes": ["catalog:read", "catalog:write", "pricing:read", "pricing:propose"], "expiresAt": "2027-06-30T00:00:00Z" }
```

An agent token never gets `pricing:publish`: publishing prices is a human action in the admin. The plain token (`sr_...`) is shown once in the response. Store it in a secret manager; it cannot be read again. Revoke it with `revoke_api_token`.

## Connect Claude Code

```bash
claude mcp add --transport http snapremote https://sr-api.trustless-commerce.com/mcp \
  --header "Authorization: Bearer $SNAPREMOTE_TOKEN"
```

## Catalog tools

| Tool | Scope | Purpose |
| --- | --- | --- |
| `find_products` | catalog:read | Search by name (any language), slug, SKU or variant label; returns variants with the shop price. |
| `edit_catalog_item` | catalog:write | Edit a product found by id, slug or exact name: names, descriptions, unit, variant labels, weights, SKUs, new variants. |
| `set_prices_bulk` | pricing:propose | Set up to 500 prices on a DRAFT price list in one transaction, with a dry run. Published lists need `pricing:publish` (humans only). |
| `create_price_list` | pricing:propose | Create a draft list; `copyFromPriceListId` starts it as a full copy of another list. |
| `list_products`, `get_product` | catalog:read | Admin listing and full product detail. |
| `list_price_lists` | catalog:read | Price lists and their ids/currencies. |
| `create_product`, `update_variant`, `create_variant`, `archive_variant` | catalog:write | Lower-level product and variant edits by id. |

Mutating calls are audited and accept an `Idempotency-Key`.

## Examples

### Find by a Persian name

`find_products` with `{ "q": "برنج", "country": "US" }`. The half-space (ZWNJ) is ignored, so "چرخ کرده" finds "چرخ‌کرده". Each product comes back with `variants[].price` (`null` if that variant is unpriced in the list the shop uses).

### Rename and resize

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

### Prices: draft, bulk-set, human publishes

The shop reads published price lists only, and it uses ONE list per product: the best-ranked list (the country's own first, then global, newest first) that prices any active variant. There is no per-variant fallback, so a country list that lacks a variant hides it. Always start a draft as a copy of the live list.

1. `list_price_lists` to find the live list id and its currency.
2. `create_price_list` with `{ "name": "SE spring prices", "currency": "USD", "countryCode": "SE", "copyFromPriceListId": "<live id>" }`. The draft has every live price.
3. `set_prices_bulk` on the draft, dry run first:

```json
{
  "priceListId": "<draft id>",
  "dryRun": true,
  "items": [
    { "sku": "RICE-5", "amountMinor": 4388, "currency": "USD" },
    { "productSlug": "rice-irani", "variantLabel": "10 kg", "amountMinor": 8775, "currency": "USD" }
  ]
}
```

Read `results` (old and new amounts, per-item `error`, `compareAtDropped` when the new price reached the "was" price and it was cleared), then send the same body with `"dryRun": false`. If any item cannot be resolved or is ambiguous, nothing is applied. `applied` counts only prices that changed.
4. A human reviews and publishes the draft in the admin (`publish_price_list`, not an MCP tool).

With `country` instead of `priceListId`, a real write goes to the newest draft list of exactly that country (404 if none: create one first); a dry run shows the published list the shop uses. Writing to a published list returns 403 unless the token has `pricing:publish`; an archived list returns 409.

## Money rules

- Amounts are integers in minor units (USD cents): 12.50 USD is `1250`. Never send decimals.
- `currency` must equal the price list's currency, otherwise the call fails with 422.
- Bulk edits on a draft change nothing the shop reads until a human publishes it. Always dry-run first.
