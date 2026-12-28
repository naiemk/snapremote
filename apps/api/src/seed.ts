import { accounts, categories, deliveryDays, deliveryWindows, serviceAreas, priceLists, prices, productCountries, productTranslations, productVariants, products, staffRoles, users, type Db } from "@snapremote/db";
import { hashPassword } from "better-auth/crypto";
import { count, eq, inArray, sql } from "drizzle-orm";

/**
 * Creates the bootstrap admin when no staff user exists. The account has no TOTP yet:
 * it can sign in with the password but every scoped call is refused (two_factor_required)
 * until it enrols via /v1/auth/two-factor/enable.
 */
export async function seedBootstrapAdmin(
  db: Db,
  email: string,
  password: string,
  log: { warn: (o: object, m: string) => void } = { warn: (o, m) => console.warn(m, o) },
): Promise<"created" | "skipped" | "email_taken"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(users).where(eq(users.kind, "staff"));
  if (n > 0) return "skipped";
  const passwordHash = await hashPassword(password);
  const outcome = await db.transaction(async (tx) => {
    const [u] = await tx
      .insert(users)
      .values({ email: email.toLowerCase(), name: "Bootstrap admin", kind: "staff", emailVerified: true })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (!u) return "email_taken" as const;
    await tx.insert(accounts).values({ userId: u!.id, accountId: u!.id, providerId: "credential", password: passwordHash });
    await tx.insert(staffRoles).values({ userId: u!.id, role: "admin" });
    return "created" as const;
  });
  if (outcome === "email_taken") log.warn({ email }, "bootstrap admin not created: the email already belongs to a non-staff user");
  return outcome;
}

type SeedProduct = {
  slug: string;
  cat: string;
  sku: string;
  cents: number;
  /** Compare-at (was) price in cents, for demo deals. */
  was?: number;
  unit?: string;
  weightG: number;
  countries: string[];
  tr: Partial<Record<"en" | "sv" | "fa" | "tr", { name: string; description: string }>>;
  variant: Record<string, string>;
};

const SEED_CATEGORIES = [
  { slug: "pantry", sort: 1, name: { en: "Pantry", sv: "Skafferi", fa: "خواربار", tr: "Kiler" } },
  { slug: "snacks", sort: 2, name: { en: "Snacks", sv: "Snacks", fa: "تنقلات", tr: "Atıştırmalık" } },
  { slug: "drinks", sort: 3, name: { en: "Drinks", sv: "Drycker", fa: "نوشیدنی", tr: "İçecekler" } },
];

const SEED_PRODUCTS: SeedProduct[] = [
  // American catalogue (English, United States)
  { slug: "peanut-butter-creamy", was: 699, cat: "pantry", sku: "US-PB-340", cents: 549, weightG: 340, countries: ["US"], variant: { en: "12 oz jar" }, tr: { en: { name: "Creamy peanut butter", description: "Classic smooth peanut butter in a 12 oz jar." } } },
  { slug: "maple-syrup-pure", cat: "pantry", sku: "US-MS-473", cents: 1299, weightG: 640, countries: ["US"], variant: { en: "16 fl oz bottle" }, tr: { en: { name: "Pure maple syrup", description: "Grade A amber maple syrup." } } },
  { slug: "tortilla-chips", was: 549, cat: "snacks", sku: "US-TC-311", cents: 399, weightG: 311, countries: ["US"], variant: { en: "11 oz bag" }, tr: { en: { name: "Tortilla chips", description: "Lightly salted corn tortilla chips." } } },
  { slug: "root-beer", was: 899, cat: "drinks", sku: "US-RB-6", cents: 649, weightG: 2130, countries: ["US"], variant: { en: "6-pack of cans" }, tr: { en: { name: "Root beer", description: "Old-fashioned root beer, six cans." } } },
  // Swedish catalogue (Swedish, Sweden)
  { slug: "knackebrod", was: 449, cat: "pantry", sku: "SE-KN-260", cents: 349, weightG: 260, countries: ["SE"], variant: { sv: "260 g paket" }, tr: { sv: { name: "Knäckebröd", description: "Frasigt rågknäcke, perfekt till frukost." }, en: { name: "Crispbread", description: "Crunchy rye crispbread." } } },
  { slug: "lingonsylt", was: 499, cat: "pantry", sku: "SE-LS-400", cents: 429, weightG: 480, countries: ["SE"], variant: { sv: "400 g burk" }, tr: { sv: { name: "Lingonsylt", description: "Klassisk lingonsylt till köttbullar." }, en: { name: "Lingonberry jam", description: "Classic jam for meatballs." } } },
  { slug: "kalles-kaviar", cat: "pantry", sku: "SE-KK-300", cents: 379, weightG: 330, countries: ["SE"], variant: { sv: "300 g tub" }, tr: { sv: { name: "Kaviar", description: "Mild rökt torskrom på tub." }, en: { name: "Smoked cod roe spread", description: "Mild spread in a tube." } } },
  { slug: "kanelbullar-mix", was: 799, cat: "snacks", sku: "SE-KB-500", cents: 599, weightG: 520, countries: ["SE"], variant: { sv: "500 g påse" }, tr: { sv: { name: "Kanelbullar, bakmix", description: "Allt du behöver för hemmagjorda kanelbullar." }, en: { name: "Cinnamon bun mix", description: "Baking mix for cinnamon buns." } } },
  // Iranian catalogue (Persian, Iran)
  { slug: "saffron-1g", was: 1199, cat: "pantry", sku: "IR-SF-1", cents: 899, weightG: 10, countries: ["IR"], variant: { fa: "۱ گرم" }, tr: { fa: { name: "زعفران", description: "زعفران سرگل درجه یک، ۱ گرم." } } },
  { slug: "basmati-rice-fa", cat: "pantry", sku: "IR-RC-2", cents: 1199, weightG: 2000, countries: ["IR"], variant: { fa: "۲ کیلوگرم" }, tr: { fa: { name: "برنج ایرانی", description: "برنج دانه بلند معطر، بسته ۲ کیلویی." } } },
  { slug: "pistachio-roasted", was: 1999, cat: "snacks", sku: "IR-PS-4", cents: 1499, weightG: 450, countries: ["IR"], variant: { fa: "۴۵۰ گرم" }, tr: { fa: { name: "پسته برشته", description: "پسته احمدآقایی شور، بسته ۴۵۰ گرمی." } } },
  { slug: "doogh", was: 349, cat: "drinks", sku: "IR-DG-1", cents: 249, weightG: 1100, countries: ["IR"], variant: { fa: "۱ لیتر" }, tr: { fa: { name: "دوغ", description: "دوغ گازدار با نعناع." } } },
  // Turkish catalogue (Turkish, Turkey)
  { slug: "turkish-delight", was: 799, cat: "snacks", sku: "TR-LK-400", cents: 549, weightG: 400, countries: ["TR"], variant: { tr: "400 g kutu" }, tr: { tr: { name: "Antep fıstıklı lokum", description: "Geleneksel Antep fıstıklı lokum, 400 g kutu." }, en: { name: "Pistachio Turkish delight", description: "Traditional pistachio lokum." } } },
  { slug: "cay-rize", cat: "drinks", sku: "TR-CY-500", cents: 649, weightG: 520, countries: ["TR"], variant: { tr: "500 g paket" }, tr: { tr: { name: "Rize çayı", description: "Siyah çay, 500 g paket." }, en: { name: "Rize black tea", description: "Black tea, 500 g pack." } } },
  { slug: "tahin-pekmez", was: 599, cat: "pantry", sku: "TR-TP-600", cents: 449, weightG: 640, countries: ["TR"], variant: { tr: "600 g kavanoz" }, tr: { tr: { name: "Tahin pekmez", description: "Tahin ve üzüm pekmezi, 600 g kavanoz." }, en: { name: "Tahini and grape molasses", description: "Breakfast spread." } } },
  { slug: "zeytinyagi", was: 1799, cat: "pantry", sku: "TR-ZY-1", cents: 1399, weightG: 920, countries: ["TR"], variant: { tr: "1 litre şişe" }, tr: { tr: { name: "Sızma zeytinyağı", description: "Soğuk sıkım sızma zeytinyağı, 1 litre." }, en: { name: "Extra virgin olive oil", description: "Cold-pressed, 1 litre." } } },
];

/**
 * Dev-only demo catalogue: one national flavour per market. English products are
 * American and sold in the US, Swedish ones in Sweden, Persian ones in Iran. No-op when
 * any product already exists. Image uploads are optional and left to the admin UI.
 */
export async function seedDemoCatalog(db: Db): Promise<"seeded" | "skipped"> {
  const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(products);
  if (n > 0) return "skipped";
  await db.transaction(async (tx) => {
    const cats = new Map<string, string>();
    for (const c of SEED_CATEGORIES) {
      const [r] = await tx.insert(categories).values(c).returning({ id: categories.id });
      cats.set(c.slug, r!.id);
    }
    const [pl] = await tx
      .insert(priceLists)
      .values({ name: "Demo EUR", currency: "EUR", status: "draft" })
      .returning({ id: priceLists.id });
    for (const sp of SEED_PRODUCTS) {
      const [p] = await tx
        .insert(products)
        .values({ slug: sp.slug, categoryId: cats.get(sp.cat)!, status: "published", unit: sp.unit ?? "pcs", essential: sp.cat === "pantry" })
        .returning({ id: products.id });
      await tx.insert(productTranslations).values(Object.entries(sp.tr).map(([locale, t]) => ({ productId: p!.id, locale, name: t.name, description: t.description, approved: true })));
      await tx.insert(productCountries).values(sp.countries.map((countryCode) => ({ productId: p!.id, countryCode, available: true })));
      const [v] = await tx.insert(productVariants).values({ productId: p!.id, sku: sp.sku, name: sp.variant, weightG: sp.weightG }).returning({ id: productVariants.id });
      await tx.insert(prices).values({ priceListId: pl!.id, variantId: v!.id, amountMinor: BigInt(sp.cents), compareAtMinor: sp.was ? BigInt(sp.was) : null, currency: "EUR" });
    }
    await tx
      .update(priceLists)
      .set({ status: "published", publishedAt: new Date(), version: sql`${priceLists.version} + 1` })
      .where(eq(priceLists.id, pl!.id));
  });
  return "seeded";
}

/**
 * Idempotent top-up for databases seeded before deals existed: adds demo products missing by slug
 * (e.g. the Turkish ones) and sets demo compare-at prices where none is set. No-op without the demo list.
 */
export async function seedDemoDeals(db: Db): Promise<"seeded" | "skipped"> {
  const [pl] = await db.select({ id: priceLists.id, currency: priceLists.currency }).from(priceLists).where(inArray(priceLists.name, ["Demo EUR", "Demo USD"])).limit(1);
  if (!pl) return "skipped";
  let changed = false;
  await db.transaction(async (tx) => {
    const cats = new Map((await tx.select({ id: categories.id, slug: categories.slug }).from(categories)).map((c) => [c.slug, c.id]));
    const have = new Set((await tx.select({ slug: products.slug }).from(products)).map((r) => r.slug));
    for (const sp of SEED_PRODUCTS) {
      if (!have.has(sp.slug) && cats.has(sp.cat)) {
        const [p] = await tx.insert(products).values({ slug: sp.slug, categoryId: cats.get(sp.cat)!, status: "published", unit: sp.unit ?? "pcs", essential: sp.cat === "pantry" }).returning({ id: products.id });
        await tx.insert(productTranslations).values(Object.entries(sp.tr).map(([locale, t]) => ({ productId: p!.id, locale, name: t.name, description: t.description, approved: true })));
        await tx.insert(productCountries).values(sp.countries.map((countryCode) => ({ productId: p!.id, countryCode, available: true })));
        const [v] = await tx.insert(productVariants).values({ productId: p!.id, sku: sp.sku, name: sp.variant, weightG: sp.weightG }).returning({ id: productVariants.id });
        await tx.insert(prices).values({ priceListId: pl.id, variantId: v!.id, amountMinor: BigInt(sp.cents), compareAtMinor: sp.was ? BigInt(sp.was) : null, currency: pl.currency });
        changed = true;
      } else if (sp.was) {
        const r = await tx.execute(sql`update prices set compare_at_minor = ${sp.was} where price_list_id = ${pl.id} and compare_at_minor is null and amount_minor < ${sp.was}
          and variant_id in (select id from product_variants where sku = ${sp.sku}) returning id`);
        if (r.rows.length > 0) changed = true;
      }
    }
  });
  return changed ? "seeded" : "skipped";
}

const SEED_AREAS = [
  { countryCode: "US", slug: "us-all", timezone: "America/Chicago", name: { en: "United States" } },
  { countryCode: "CA", slug: "ca-all", timezone: "America/Toronto", name: { en: "Canada" } },
  { countryCode: "SE", slug: "se-all", timezone: "Europe/Stockholm", name: { en: "Sweden", sv: "Sverige" } },
  { countryCode: "AE", slug: "ae-all", timezone: "Asia/Dubai", name: { en: "United Arab Emirates" } },
  { countryCode: "TR", slug: "tr-all", timezone: "Europe/Istanbul", name: { en: "Turkey", tr: "Türkiye" } },
  // Iran: Saturday to Thursday (Friday is the weekend). Still hidden by the country kill switch when it is off.
  { countryCode: "IR", slug: "ir-tehran", timezone: "Asia/Tehran", name: { en: "Tehran", fa: "تهران" }, weekdays: [6, 0, 1, 2, 3, 4] },
];

/**
 * Dev-only demo service areas: one area (no polygon) per pilot market, with six delivery days and
 * two windows. Adds only the slugs that are missing, so a box seeded earlier gains new markets.
 */
export async function seedDemoAreas(db: Db): Promise<"seeded" | "skipped"> {
  const have = new Set((await db.select({ slug: serviceAreas.slug }).from(serviceAreas)).map((r) => r.slug));
  const missing = SEED_AREAS.filter((a) => !have.has(a.slug));
  if (missing.length === 0) return "skipped";
  await db.transaction(async (tx) => {
    for (const { weekdays = [1, 2, 3, 4, 5, 6], ...a } of missing) {
      const [area] = await tx.insert(serviceAreas).values(a).returning({ id: serviceAreas.id });
      await tx.insert(deliveryDays).values(weekdays.map((weekday) => ({ serviceAreaId: area!.id, weekday, cutoffTime: "12:00", leadDays: 1 })));
      await tx.insert(deliveryWindows).values([
        { serviceAreaId: area!.id, label: "09:00-13:00", startsAt: "09:00", endsAt: "13:00" },
        { serviceAreaId: area!.id, label: "14:00-18:00", startsAt: "14:00", endsAt: "18:00" },
      ]);
    }
  });
  return "seeded";
}
