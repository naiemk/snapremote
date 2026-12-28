# 09 — V1 / Beta scope (2026-12-18)

This page is the build brief for v1 (beta). Where it conflicts with older pages, this page wins. Decisions: D-22 to D-32 in [decisions.md](decisions.md).

## 1. Positioning

- **"Buy something and send it to friends and family, anywhere we deliver."** We take care of the family's needs end to end, at the best price. We are not a middleman between a supermarket and the customer (D-22).
- Customer-facing screens never name the stores we buy from. Fulfillment vendors are visible only in the back office.
- The English site does not mention Iran. Sample and marketing content follows the selected language and country (see §3).

## 2. Markets (delivery countries)

| Country | Code | V1 status | Notes |
|---|---|---|---|
| United States | US | enabled | |
| Canada | CA | enabled | |
| Sweden | SE | enabled | |
| United Arab Emirates | AE | enabled | |
| Turkey | TR | enabled | |
| Iran | IR | enabled in the pilot, behind a kill switch | See §5 |

- The buyer can be anywhere. The **delivery country** is chosen per recipient and per order, and it drives the address form, phone format, catalog, delivery slots and taxes.
- Countries are data (a `countries` table with `enabled`, address schema, phone rules, currency and tax settings), not code branches.

## 3. Languages

- **English, Swedish, Farsi, Turkish** (D-23). Arabic is not required.
- Farsi: RTL, Persian digits, Jalali dates as an option. The other three: LTR.
- Language and country are independent: a Swedish-speaking buyer can send to Turkey. The language changes the UI; the country changes the address form and sample data.
- Every UI string goes through the translation catalog; product names and descriptions are stored per language (`name_en`, `name_sv`, `name_fa`, `name_tr`); a human approves machine drafts.

## 4. Addresses (per country)

Each country has an address schema: the fields, their order, which ones are required, validation and the display format (D-24).

| Country | Fields (in display order) | Validation |
|---|---|---|
| US | Street, Apt/Unit, City, State (dropdown), ZIP | ZIP `^\d{5}(-\d{4})?$`; state from list |
| CA | Street, Unit, City, Province (dropdown), Postal code | `A1A 1A1` |
| SE | Street + number, Apartment no. / c/o, Postal code, City | `123 45` |
| AE | Emirate (dropdown), Area / Community, Building or Villa, Street, Apartment, Landmark; **map pin recommended** | No postcodes; the pin and the landmark matter more than the text |
| TR | İl (province), İlçe (district), Mahalle (neighbourhood), Street (Cadde/Sokak), Building no., Apartment no., Postal code | Postal code 5 digits; İl/İlçe from lists |
| IR | Province, City, District / neighbourhood (محله), Main street, Side street / alley (کوچه), Plaque (پلاک), Floor/Unit (طبقه/واحد), Postal code (optional), **map pin required**, landmark / notes | Postal code 10 digits when given; the **pin is mandatory** |

- **Iran addresses are free-form in practice** (main street → side street → alley → plaque), so the text is not enough: the recipient's location is a **map pin**, and the text fields help the courier (D-25). The pin is stored as lat/lng with an accuracy note.
- The map uses OpenStreetMap tiles through our own proxy (D-10); no Google services, which are unreliable in Iran.
- The buyer can send a **"confirm your address"** link to the recipient, who drops the pin and fills the details on their phone (no account needed). Same link works for every country; it is the default for AE and IR.
- Phone numbers: per-country format and validation (E.164 stored), with country-code picker defaulted from the delivery country.

## 5. Iran kill switch

- **Admin → Settings → Countries** lists every country with an on/off switch. Turning a country off (D-26):
  - removes it from the checkout and recipient country pickers;
  - blocks new orders and subscription renewals to it (existing ones are flagged for ops to refund or hold);
  - shows a short "not available right now" notice to buyers whose saved recipients are in that country.
- The switch is audited (who, when, why) and needs the `admin` role. Iran is **on** in the pilot and is expected to be turned **off** before a wider launch until payments and legal allow it.
- Risk note: while Iran is on and PayPal is the rail, an Iran order can get the PayPal account limited for all countries (see §6).

## 6. Payments

- **PayPal (business account) is the checkout rail for v1** (D-27), behind the rail-agnostic payment interface; a second rail (card processor) stays ready in case the account is limited.
- Build against the PayPal **sandbox** first. Live credentials are kept on the server, never in the repo or chat.
- Prices are shown and charged in EUR for every country (decision 2026-12-28). Each country has its own EUR price list: no FX conversion. USD stays supported for existing orders, ledger rows and wallets.
- The checkout shows only what is real: no "Stripe-style encryption" text and no sample card brands. Payment terms are written out on the checkout and on a **Payment terms** page (D-28).
- D-18 still holds: no real money until the pre-prod legal gate passes.

## 7. Product features added for v1

- **Free delivery above a threshold** (per country, set in admin) (D-29).
- **Smart substitution:** when an item is out of stock, offer a similar item, priority on essentials. The buyer sets the rule per order or per item: "pick the best match", "call/message me", or "refund it". The substitute's price difference is refunded or absorbed, never charged extra without consent (D-30).
- **Refund policy page** and a "changed my mind" path: cancel for free before the order is placed with the vendor; after that, perishables are not refundable unless they are wrong or damaged (photo proof); non-perishables per country rules (D-31).
- **New-customer onboarding page:** what we do, how delivery works, countries, how to pay, refunds, FAQ.
- **Real product photos** in place of emoji (the owner supplies the photos; the design system's image specs apply).
- **Proof of delivery:** photo, timestamp and recipient name, which also supports PayPal disputes.

## 8. Mobile-first

- Every screen is designed for a 360–390 px phone first, then widened (D-32). This includes the back office's daily screens (orders, fulfillment, care) and the fulfiller app.
- Thumb-reachable primary actions (bottom bar or sticky footer), 44 px minimum tap targets, no horizontal scroll, forms with the right mobile keyboards (`inputmode`), and the map pin usable with one thumb.
- Acceptance check for every page: it works at 360 px wide in all four languages, including RTL.
