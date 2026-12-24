# MCP agent guide: managing the catalog

SnapRemote exposes every API route as an MCP tool. This guide covers the catalog tools.

- MCP URL: `https://sr-api.trustless-commerce.com/mcp` (streamable HTTP)
- Auth header: `Authorization: Bearer sr_...`

## Get a token

An admin mints a token with the `create_api_token` tool (or `POST /v1/admin/api-tokens`):

```json
{ "name": "catalog agent", "scopes": ["catalog:read", "catalog:write"], "expiresAt": "2027-06-30T00:00:00Z" }
```

The plain token (`sr_...`) is shown once in the response. Store it in a secret manager; it cannot be read again. Revoke it with `revoke_api_token`.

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
| `set_prices_bulk` | catalog:write | Set up to 500 prices in one transaction, with a dry run. |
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

### Bulk prices: dry run, then apply

```json
{
  "country": "US",
  "dryRun": true,
  "items": [
    { "sku": "RICE-5", "amountMinor": 4388, "currency": "USD" },
    { "productSlug": "rice-irani", "variantLabel": "10 kg", "amountMinor": 8775, "currency": "USD" }
  ]
}
```

Read `results` (old and new amounts, per-item `error`), then send the same body with `"dryRun": false`. If any item cannot be resolved or is ambiguous, nothing is applied and each item reports its status. `priceListId` can be given instead of `country`.

## Money rules

- Amounts are integers in minor units (USD cents): 12.50 USD is `1250`. Never send decimals.
- `currency` must equal the price list's currency, otherwise the call fails with 422.
- Bulk edits change the price list in place, including a published list the shop reads right now. Always dry-run first.
