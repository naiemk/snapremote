# 04 — Design System

## 1. Brand direction

**"Fresh market, family warmth."** Clean like Instacart, warm like a Persian bazaar. Fresh green (sabzi, pistachio), saffron gold and pomegranate red. Lots of white space; the product photos are the colour.

- **Voice:** warm, short, respectful ("for your family", "for Maman"). Never guilt-trippy. Persian copy is written by a native writer, not translated literally.
- **Name and trade dress ([D-21](decisions.md#proposed-decisions)):** the "Snap…" name is kept by choice. Everything else must be clearly our own: logo, wordmark, colour mix (deep green + saffron + pomegranate, not a bright single-green), icons and copy. Never reuse Snapp's or Snapp Market's logo, colours, mascot, layouts or slogans.
- **Motifs (sparingly):** a subtle *girih* geometric pattern in empty states and on the gift card; a *boteh* (paisley) only on occasion themes.

## 2. Colour tokens

All pairs below meet WCAG AA where text is used.

| Token | Hex | Use |
|---|---|---|
| `brand-600` (primary) | `#177A42` | Primary buttons, links, active tab. White text: 5.4:1 ✓ |
| `brand-700` | `#11633A` | Hover/pressed |
| `brand-500` | `#22A05A` | Illustrations, progress fills (no text on it) |
| `brand-50` | `#E9F6EE` | Selected chips, subtle backgrounds |
| `saffron-500` (accent) | `#F5A623` | Deals, "save X%", highlights. **Ink text only** on it |
| `saffron-50` | `#FFF6E5` | Promo banners background |
| `pomegranate-600` | `#B4232F` | Occasion and gift accents (Yalda/Nowruz), sale price text. White text ✓ |
| `ink-900` | `#1B1F1D` | Main text |
| `ink-600` | `#4B5550` | Secondary text |
| `ink-400` | `#8A938E` | Placeholder, disabled (not for essential text) |
| `line-200` | `#E6E8E3` | Borders, dividers |
| `surface-0` | `#FFFFFF` | Cards |
| `surface-50` | `#FAFAF7` | App background (warm off-white) |
| `surface-100` | `#F3F4F0` | Product image tile background |
| `success` | `#177A42` | = brand |
| `warning` | `#B45309` | Text-safe amber |
| `danger` | `#D92D20` | Errors, destructive actions |
| `info` | `#2563EB` | Info banners |

**Dark mode:** buyer app in M2 (follows the system). Back office: dark mode in M1 (staff preference). The tokens are defined as CSS variables (shadcn convention: `--primary`, `--background`, …), so the theme switch is free.

**Charts (Finance):** use the validated categorical palette from the `dataviz` skill, mapped to tokens. Never reuse the semantic red/green for series.

## 3. Typography

| Role | Latin | Persian | Size / line (mobile → desktop) |
|---|---|---|---|
| Display | Inter Display 700 | Vazirmatn 800 | 28/34 → 40/48 |
| H1 | Inter 700 | Vazirmatn 700 | 24/30 → 32/40 |
| H2 | Inter 600 | Vazirmatn 700 | 20/28 → 24/32 |
| Body | Inter 400 | Vazirmatn 400 | 16/24 |
| Small | Inter 500 | Vazirmatn 500 | 13/18 |
| Price | Inter 700 (tabular nums) | Vazirmatn 700 (FA digits) | 16–18 |

- Both are OFL. **Self-host** the fonts (`@fontsource/inter`, `vazirmatn` npm); no Google Fonts CDN (see the Iran filtering note in [02 §4](02-compliance-payments-fx.md#4-iran-operating-constraints)).
- Persian needs ~10% more line height. The FA theme bumps `leading`.

## 4. Layout, spacing and shape

- **4px base grid;** spacing scale 4, 8, 12, 16, 20, 24, 32, 40, 48, 64.
- **Breakpoints:** `sm 640` · `md 768` (tablet: 2-col checkout) · `lg 1024` (desktop nav) · `xl 1280` (max content width 1200).
- **Product grid:** 2 columns (<640), 3 (≥640), 4 (≥1024), 5–6 (≥1280).
- **Radius:** 12px cards, 10px buttons and inputs, 999px chips and steppers, 20px bottom sheets.
- **Elevation:** a flat look. Cards have a 1px `line-200` border and no shadow. Shadows only on floating elements (cart FAB, sheets, popovers).
- **Touch targets** ≥ 44×44. Primary buttons are 48px high on mobile.

## 5. Component libraries

Chosen for accessibility, RTL support, mobile feel and speed of building. Each library carries interaction feedback (focus, pressed, loading, error) so we don't hand-roll it.

| Need | Library | Why |
|---|---|---|
| Styling | **Tailwind CSS v4** | Tokens as CSS variables, logical-property utilities for RTL, fast |
| Core components | **shadcn/ui** (on **Radix UI** primitives) | Accessible primitives (dialog, popover, select, tabs, toast), owned source we can restyle, `DirectionProvider` for RTL. The de-facto standard in 2025–26 |
| Mobile bottom sheets / drawers | **Vaul** | Native-feel drag-to-dismiss sheets (cart, swap, filters) |
| Toasts | **Sonner** | Undo actions, promise toasts (loading → success/error) |
| Carousels | **Embla Carousel** | Light, RTL-aware, touch-friendly rails and hero |
| Motion | **Motion** (Framer Motion) | Add-to-cart micro-interactions, stepper transitions; respect `prefers-reduced-motion` |
| Forms | **React Hook Form + Zod** | Same Zod schemas as the API (shared package) → identical validation on client and server |
| Server state | **TanStack Query** | Optimistic cart updates, retries, cache, offline persistence for the ops PWA |
| Tables (Back Office) | **TanStack Table** + shadcn Data Table | Sorting, filtering, column visibility, row selection, virtualisation for large catalogs |
| Command palette | **cmdk** | ⌘K in the Back Office |
| Charts (Finance) | **Recharts** via shadcn Charts | Theming with our tokens; enough for the KPIs. ECharts later if needed |
| Dates | **date-fns** + `date-fns-jalali`; `react-day-picker` | Jalali support for the FA calendars |
| Drag & drop | **dnd-kit** | Category tree, package content planner, assigning lines to deliveries |
| Uploads | **Uppy** (dashboard + S3 multipart) or `react-dropzone` | Bulk product photos with progress and resume |
| Maps | **MapLibre GL** + Neshan tiles/API | Address pin, service-area polygons |
| Icons | **Lucide** | Consistent stroke icons, tree-shakable; plus a small custom set (sabzi, lavash, saffron) |
| PWA / offline | **Serwist** (Workbox successor for Next.js) | Offline fulfillment queue, receipt and POD photo upload queue |

**Rule:** no extra UI kit (no MUI, no Ant Design) next to shadcn. One look, one bundle.

## 6. Core components (inventory)

`ProductCard` · `QtyStepper` · `PriceTag` (with the estimated-weight badge) · `CategoryTile` · `RailCarousel` · `RecipientChip` · `RecipientPicker` · `AddressForm` (with map) · `DeliveryDayPicker` (Gregorian/Jalali, broad window) · `CartGroup` · `CheckoutStepper` · `GiftCardEditor` + `GiftCardPreview` · `PaymentRailPicker` · `CryptoInvoicePanel` (QR, countdown, live status) · `OrderTimeline` · `PODViewer` · `SubscriptionCard` · `BoxCustomiser` · `WalletBalance` · `EmptyState` · `OfflineBanner` · `LanguageCurrencySwitcher`.
Back Office: `DataTable` · `SidePanel` · `StatusBadge` · `KPIStat` (value, delta, sparkline) · `ImageManager` · `BulkEditBar` · `ReviewQueue` · `AuditTrail` · `FulfillmentLine` (as ordered / actual / substituted / missing) · `SlaTimer` · `ReceiptCapture` · `AlertRule` editor.

Components live in `packages/ui`, documented in **Storybook** with stories for LTR/RTL × light/dark × mobile/desktop, and with visual regression tests (Playwright screenshots).

## 7. Imagery and asset plan

### 7.1 Product photography (the most important asset)

- **Standard:** square 1:1, product centred on a **pure light background** (`#F3F4F0` tile shows through a cut-out PNG/WebP), soft shadow, no props. This is Instacart-style consistency.
- **Source, in order of preference:**
  1. **Own photography in Tehran** (a light box + phone is enough). One shoot day for the launch catalog of ~400 SKUs. Best for trust ("this is the real product").
  2. **Supplier and brand pack shots** for packaged goods (ask suppliers; many Iranian brands publish them).
  3. **Background removal + normalisation pipeline** (automated; an MCP tool `media.normalize`): remove background → centre → pad → 1200×1200 WebP/AVIF → generate 200/400/800 sizes.
  4. **AI-generated imagery only for lifestyle and marketing**, never as a product photo (it misrepresents the product).
- **Lifestyle and hero imagery:** Persian family table, sofreh, a bazaar fruit stall, a sabzi bundle, a saffron close-up, a pomegranate (Yalda), haft-sin (Nowruz). Sources: own shoots; licensed stock (Unsplash/Pexels for placeholders only; check each licence); commissioned illustration.

### 7.2 Illustrations

- A **spot-illustration set** (~20) for empty states, onboarding, "how it works", errors and success: a flat style, the brand palette, warm characters (a grandmother receiving a box, a courier on a motorbike, a box with a heart).
- Placeholder until commissioned: **unDraw**-style open illustrations recoloured to `brand-600`. Commission a Persian illustrator for the final set.

### 7.3 Icons and category tiles

- Lucide for UI. **Category tiles** use photographic cut-outs (an apple, a carrot bundle, a lamb chop, a milk bottle, lavash, rice, a tea glass) on soft coloured circles. This is warmer than icons and is how Getir and Instacart do it.

### 7.4 Brand assets to produce (M0/M1 task list)

| Asset | Owner | Phase |
|---|---|---|
| Logo + wordmark (EN + FA), app icon, favicon set | Designer | M0 |
| Colour + type tokens (this doc → `packages/ui/tokens`) | Eng | M0 |
| Gift card designs ×6 (general, birthday, Nowruz, Yalda, Mother's Day, get well), A6 print PDF template with FA/EN text slots | Designer | M1 |
| Gift card print-at-vendor kit (PDF the fulfiller sends to the vendor or a print shop) | Designer | M1 |
| Category tile cut-outs ×16 | Photo | M1 |
| Product photos ×400 | Photo + pipeline | M1 |
| Spot illustrations ×20 | Illustrator | M1–M2 |
| Occasion landing heroes (Nowruz, Yalda) | Designer | M2 (Yalda is 21 Dec, Nowruz is 20/21 Mar: plan around these) |
| Email templates (React Email) EN/FA | Eng + designer | M1 |
| Social and ads kit (Instagram/Telegram) | Marketing | M2 |

The asset inventory lives in `assets/README.md`, with licence notes per file (source, licence, attribution).

## 8. Motion and feedback

- Add to cart: the "+" morphs into the stepper (150ms), and the cart badge bumps (scale 1→1.2→1).
- Page transitions: none on web (speed); a shared-element product image on mobile only (later, native).
- Durations of 120–240ms, ease-out. `prefers-reduced-motion` turns them off.
- Haptics (native, M3): add to cart, success.
