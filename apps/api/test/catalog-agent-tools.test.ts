import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, runMigrations } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import { createHmac } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { seedBootstrapAdmin } from "../src/seed.js";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secretB32: string): string {
  let bits = "";
  for (const ch of secretB32.replace(/=+$/, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping integration tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!(container ?? externalUrl))("catalog agent tools (find, edit, bulk prices)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let setup: Record<string, string>;
  let agent: Record<string, string>;
  let reader: Record<string, string>;
  let publisher: Record<string, string>;
  let writeOnly: Record<string, string>;
  let listId: string;
  let lambId: string;
  let riceId: string;
  let riceVariants: { id: string; sku: string }[];
  let lambVariant: string;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown, headers = agent) => app.inject({ method, url, payload: payload as object, headers });
  const find = (q: string, extra = "") => call("GET", `/v1/admin/catalog/find?q=${encodeURIComponent(q)}${extra}`);
  const bulk = (body: object, headers = agent) => call("POST", "/v1/admin/catalog/prices-bulk", body, { ...headers, "idempotency-key": "k-" + Math.random() });

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: "silent", devMode: true, rateLimit: false });
    setup = await tokenHeaders(["catalog:read", "catalog:write", "pricing:propose", "pricing:publish"]);
    agent = await tokenHeaders(["catalog:read", "catalog:write", "pricing:propose"]);
    // Editing a published list needs pricing:publish AND a signed-in staff session (keys edit drafts only).
    const origin = { origin: "http://localhost:3000" };
    const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const auth = (url: string, payload: object, cookie?: string) => app.inject({ method: "POST", url, payload, headers: { ...origin, ...(cookie ? { cookie } : {}) } });
    const email = `pub-${Date.now()}@example.com`, password = "correct-horse-battery";
    expect(await seedBootstrapAdmin(db, email, password)).toBe("created");
    const c1 = cookiesOf(await auth("/v1/auth/sign-in/email", { email, password }));
    const secret = new URL((await auth("/v1/auth/two-factor/enable", { password }, c1)).json().totpURI).searchParams.get("secret")!;
    expect((await auth("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, c1)).statusCode).toBe(200);
    const c2 = cookiesOf(await auth("/v1/auth/sign-in/email", { email, password }));
    const done = await auth("/v1/auth/two-factor/verify-totp", { code: totp(secret) }, c2);
    expect(done.statusCode).toBe(200);
    publisher = { ...origin, cookie: cookiesOf(done) };
    writeOnly = await tokenHeaders(["catalog:read", "catalog:write"]);
    reader = await tokenHeaders(["catalog:read"]);

    const cat = (await call("POST", "/v1/admin/categories", { slug: "meat-t", name: { en: "Meat" } }, setup)).json();
    const pl = (await call("POST", "/v1/admin/price-lists", { name: "agent USD SE", currency: "USD", countryCode: "SE" }, setup)).json();
    listId = pl.id;
    const mk = async (body: object) => (await call("POST", "/v1/admin/products", { categoryId: cat.id, countries: ["US"], ...body }, setup)).json();
    const lamb = await mk({
      slug: "lamb-t",
      translations: [{ locale: "en", name: "Lamb" }, { locale: "fa", name: "گوشت گوسفندی" }],
      variants: [{ sku: "LAMB-1", name: { en: "1 kg", fa: "۱ کیلوگرم" }, weightG: 1000 }],
    });
    lambId = lamb.id;
    lambVariant = lamb.variants[0].id;
    const rice = await mk({
      slug: "rice-t",
      translations: [{ locale: "en", name: "Iranian rice" }, { locale: "fa", name: "برنج ایرانی" }],
      variants: [{ sku: "RICE-5", name: { en: "5 kg" }, weightG: 5000 }, { sku: "RICE-10", name: { en: "10 kg" }, weightG: 10000 }],
    });
    riceId = rice.id;
    riceVariants = rice.variants;
    await mk({ slug: "dup-a", translations: [{ locale: "en", name: "Twin" }], variants: [{ sku: "TWIN-A", name: { en: "x" } }] });
    await mk({ slug: "dup-b", translations: [{ locale: "en", name: "Twin" }], variants: [{ sku: "TWIN-B", name: { en: "x" } }] });
    await call("PUT", `/v1/admin/variants/${lambVariant}/prices/${listId}`, { amountMinor: 1500 }, setup);
    await call("PUT", `/v1/admin/variants/${riceVariants[0]!.id}/prices/${listId}`, { amountMinor: 3000 }, setup);
    await call("PUT", `/v1/admin/variants/${riceVariants[1]!.id}/prices/${listId}`, { amountMinor: 6000 }, setup);
    expect((await call("POST", `/v1/admin/price-lists/${listId}/publish`, {}, setup)).statusCode).toBe(200);
  }, 120_000);
  afterAll(async () => {
    await app?.close();
    await close?.();
  });

  it("finds products by Persian name, slug, SKU and label, with prices", async () => {
    const r = (await find("گوسفندی")).json();
    expect(r.products).toHaveLength(1);
    expect(r.products[0]).toMatchObject({ id: lambId, slug: "lamb-t", category: "meat-t", unit: "pcs", name: { en: "Lamb", fa: "گوشت گوسفندی" } });
    expect(r.products[0].variants[0]).toMatchObject({ sku: "LAMB-1", weightGrams: 1000, label: { en: "1 kg" }, price: null });
    expect((await find("RICE-5", "&country=SE")).json().products[0].slug).toBe("rice-t");
    expect((await find("lamb-1")).json().products).toHaveLength(1);
    const priced = (await find("برنج", "&country=SE")).json().products[0];
    expect(priced.variants.map((v: { price: { amountMinor: number } }) => v.price.amountMinor)).toEqual([3000, 6000]);
    expect(priced.variants[0].price).toMatchObject({ priceListId: listId, currency: "USD" });
    expect((await find("rice-t", "&category=nope")).json().products).toHaveLength(0);
  });

  it("edits by name: rename, resize, add variant; one audit row with before/after", async () => {
    const res = await call("POST", "/v1/admin/catalog/edit", {
      name: "گوشت گوسفندی",
      patch: {
        name: { en: "Lamb leg, bone-in", fa: "ران گوسفندی با استخوان" },
        variants: [{ currentLabel: "1 kg", weightGrams: 1100, label: { en: "1 kg (leg)" } }],
        addVariants: [{ label: { en: "2 kg", fa: "۲ کیلوگرم" }, weightGrams: 2000 }],
      },
    });
    expect(res.statusCode).toBe(200);
    const p = res.json();
    expect(p.name).toEqual({ en: "Lamb leg, bone-in", fa: "ران گوسفندی با استخوان" });
    expect(p.variants).toHaveLength(2);
    expect(p.variants[0]).toMatchObject({ id: lambVariant, weightGrams: 1100, label: { en: "1 kg (leg)", fa: "۱ کیلوگرم" } });
    expect(p.variants[1]).toMatchObject({ weightGrams: 2000, label: { en: "2 kg", fa: "۲ کیلوگرم" } });
    expect(p.variants[1].sku).toBeTruthy();
    const rows = await db.select().from(auditLog).where(eq(auditLog.entityId, lambId));
    const row = rows.filter((r) => r.action === "catalog.edit_item");
    expect(row).toHaveLength(1);
    expect((row[0]!.before as { variants: unknown[] }).variants).toHaveLength(1);
    expect((row[0]!.after as { variants: unknown[] }).variants).toHaveLength(2);
    expect((await call("POST", "/v1/admin/catalog/edit", { slug: "nope-t", patch: {} })).statusCode).toBe(404);
  });

  it("returns 409 for an ambiguous name", async () => {
    const res = await call("POST", "/v1/admin/catalog/edit", { name: "twin", patch: { unit: "kg" } });
    expect(res.statusCode).toBe(409);
    expect((await call("POST", "/v1/admin/catalog/edit", { slug: "dup-a", patch: { unit: "kg" } })).json().unit).toBe("kg");
  });

  const oldPrices = async () => (await find("rice-t", "&country=SE")).json().products[0].variants.map((v: { price: { amountMinor: number } }) => v.price.amountMinor);

  it("dry-run changes nothing", async () => {
    const r = await bulk({ priceListId: listId, dryRun: true, items: [{ sku: "RICE-5", amountMinor: 3100, currency: "USD" }] });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ applied: 0, dryRun: true, results: [{ index: 0, sku: "RICE-5", oldAmountMinor: 3000, newAmountMinor: 3100, status: "ok" }] });
    expect(await oldPrices()).toEqual([3000, 6000]);
  });

  it("applies nothing when one item is bad", async () => {
    const r = await bulk({
      priceListId: listId,
      items: [{ sku: "RICE-5", amountMinor: 3100, currency: "USD" }, { productSlug: "rice-t", amountMinor: 1, currency: "USD" }, { sku: "NOPE", amountMinor: 1, currency: "USD" }],
    }, publisher);
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j.applied).toBe(0);
    expect(j.results.map((x: { status: string }) => x.status)).toEqual(["ok", "error", "error"]);
    expect(j.results[1].error).toMatch(/variantLabel is required/);
    expect(await oldPrices()).toEqual([3000, 6000]);
    expect((await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 1.5, currency: "USD" }] })).statusCode).toBe(400);
  });

  it("applies all prices in one go with pricing:publish, one audit row, applied counts only changes", async () => {
    const r = await bulk({
      priceListId: listId,
      items: [{ productSlug: "rice-t", variantLabel: "5 kg", amountMinor: 3100, currency: "USD" }, { variantId: riceVariants[1]!.id, amountMinor: 6000, currency: "USD" }, { productSlug: "lamb-t", variantLabel: "1 kg (leg)", amountMinor: 1600, currency: "USD" }],
    }, publisher);
    expect(r.statusCode).toBe(200);
    const j = r.json();
    expect(j).toMatchObject({ applied: 2, priceListId: listId });
    expect(j.results.map((x: { status: string }) => x.status)).toEqual(["ok", "unchanged", "ok"]);
    expect(await oldPrices()).toEqual([3100, 6000]);
    const rows = (await db.select().from(auditLog).where(eq(auditLog.entityId, listId))).filter((x) => x.action === "price.bulk_set");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after).toMatchObject({ count: 2, changes: expect.arrayContaining([{ variantId: riceVariants[0]!.id, sku: "RICE-5", old: 3000, new: 3100 }]) });
    expect((rows[0]!.after as { changes: unknown[] }).changes).toHaveLength(2);
  });

  it("rejects a currency mismatch with 422 and writes nothing", async () => {
    const r = await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 1000, currency: "EUR" }] }, publisher);
    expect(r.statusCode).toBe(422);
    expect(await oldPrices()).toEqual([3100, 6000]);
  });

  it("enforces scopes with real Bearer tokens", async () => {
    expect((await find("rice-t", "")).statusCode).toBe(200);
    expect((await call("GET", "/v1/admin/catalog/find?q=rice", undefined, reader)).statusCode).toBe(200);
    expect((await call("POST", "/v1/admin/catalog/edit", { slug: "rice-t", patch: { unit: "kg" } }, reader)).statusCode).toBe(403);
    expect((await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 1, currency: "USD" }] }, reader)).statusCode).toBe(403);
    expect((await app.inject({ method: "GET", url: "/v1/admin/catalog/find?q=rice" })).statusCode).toBe(401);
    expect(riceId).toBeTruthy();
  });

  describe("price list governance", () => {
    let draftId: string;
    it("an agent (pricing:propose) cannot change a published list; nothing changes", async () => {
      const r = await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 3999, currency: "USD" }] });
      expect(r.statusCode).toBe(403);
      expect(await oldPrices()).toEqual([3100, 6000]);
      expect((await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 1, currency: "USD" }] }, writeOnly)).statusCode).toBe(403);
      // dry run on the published list is allowed
      expect((await bulk({ priceListId: listId, dryRun: true, items: [{ sku: "RICE-5", amountMinor: 3999, currency: "USD" }] })).statusCode).toBe(200);
      // country without a draft: 404 telling to create one
      const c = await bulk({ country: "SE", items: [{ sku: "RICE-5", amountMinor: 3999, currency: "USD" }] });
      expect(c.statusCode).toBe(404);
      expect(c.json().error?.message ?? c.body).toMatch(/create_price_list/);
    });
    it("staff or a key with pricing:publish can change a published list; country + target live hits the country's own live list", async () => {
      const r = await bulk({ priceListId: listId, items: [{ sku: "RICE-5", amountMinor: 3100, currency: "USD" }] }, publisher);
      expect(r.statusCode).toBe(200);
      // country without target still means a draft, even for a publisher: no surprise live write
      expect((await bulk({ country: "SE", items: [{ sku: "RICE-5", amountMinor: 3150, currency: "USD" }] }, setup)).statusCode).toBe(404);
      expect(await oldPrices()).toEqual([3100, 6000]);
      // target live without pricing:publish: 403
      expect((await bulk({ country: "SE", target: "live", items: [{ sku: "RICE-5", amountMinor: 3150, currency: "USD" }] })).statusCode).toBe(403);
      // agent key holding pricing:publish (owner decision 2026-12-28): edits the live list directly with target live
      const k = await bulk({ country: "SE", target: "live", items: [{ sku: "RICE-5", amountMinor: 3150, currency: "USD" }] }, setup);
      expect(k.statusCode).toBe(200);
      expect(k.json().priceListId).toBe(listId);
      expect(await oldPrices()).toEqual([3150, 6000]);
      const audit = (await db.select().from(auditLog).where(eq(auditLog.entityId, listId))).filter((a) => a.action === "price.bulk_set");
      expect(audit.some((a) => a.actorType === "token")).toBe(true);
      // remove + re-set a variant price on the live list with the same key
      const del = await call("DELETE", `/v1/admin/variants/${riceVariants[0]!.id}/prices/${listId}`, undefined, setup);
      expect(del.statusCode).toBe(200);
      expect((await call("PUT", `/v1/admin/variants/${riceVariants[0]!.id}/prices/${listId}`, { amountMinor: 3100 }, setup)).statusCode).toBe(200);
      expect(await oldPrices()).toEqual([3100, 6000]);
      // a country priced only by a global (shared) list: target live refuses, naming the list
      const g = (await call("POST", "/v1/admin/price-lists", { name: "global USD t", currency: "USD" }, setup)).json();
      expect((await call("POST", `/v1/admin/price-lists/${g.id}/publish`, {}, setup)).statusCode).toBe(200);
      const gl = await bulk({ country: "US", target: "live", items: [{ sku: "RICE-5", amountMinor: 1, currency: "USD" }] }, setup);
      expect(gl.statusCode).toBe(409);
      expect(gl.json().error?.code ?? gl.body).toMatch(/global_price_list/);
    });
    it("copyFromPriceListId copies prices; the agent edits the draft (also by country) and the live list is unchanged", async () => {
      const mk = await call("POST", "/v1/admin/price-lists", { name: "SE draft", currency: "USD", countryCode: "SE", copyFromPriceListId: listId });
      expect(mk.statusCode).toBe(200);
      draftId = mk.json().id;
      expect(mk.json().status).toBe("draft");
      expect((await call("POST", "/v1/admin/price-lists", { name: "x", currency: "EUR", copyFromPriceListId: listId })).statusCode).toBe(422);
      const r = await bulk({ priceListId: draftId, items: [{ sku: "RICE-5", amountMinor: 3300, currency: "USD" }] });
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ applied: 1, results: [{ oldAmountMinor: 3100, newAmountMinor: 3300 }] });
      const byCountry = await bulk({ country: "SE", items: [{ sku: "RICE-10", amountMinor: 6100, currency: "USD" }] });
      expect(byCountry.json()).toMatchObject({ applied: 1, priceListId: draftId, results: [{ oldAmountMinor: 6000 }] });
      expect(await oldPrices()).toEqual([3100, 6000]);
    });
    it("reports compareAtDropped and keeps other results honest", async () => {
      await call("PUT", `/v1/admin/variants/${riceVariants[1]!.id}/prices/${draftId}`, { amountMinor: 6100, compareAtMinor: 7000 }, setup);
      const r = await bulk({ priceListId: draftId, items: [{ sku: "RICE-10", amountMinor: 7000, currency: "USD" }] });
      expect(r.json().results[0]).toMatchObject({ status: "ok", compareAtDropped: true });
    });
    it("lookups ignore archived products and inactive variants", async () => {
      const p = (await call("POST", "/v1/admin/products", { slug: "gone-t", countries: ["US"], translations: [{ locale: "en", name: "Gone" }], variants: [{ sku: "GONE-1", name: { en: "g" } }] }, setup)).json();
      await call("POST", `/v1/admin/products/${p.id}/archive`, {}, setup).catch(() => undefined);
      await db.execute(sql`update products set status = 'archived' where id = ${p.id}`);
      const r = await bulk({ priceListId: draftId, items: [{ sku: "GONE-1", amountMinor: 100, currency: "USD" }] });
      expect(r.json().results[0]).toMatchObject({ status: "error" });
    });
    it("edit: addVariants is idempotent, empty patch is a no-op without audit, approved is kept", async () => {
      const edit = (patch: object) => call("POST", "/v1/admin/catalog/edit", { slug: "rice-t", patch });
      const before = (await db.select().from(auditLog).where(eq(auditLog.entityId, riceId))).filter((x) => x.action === "catalog.edit_item").length;
      expect((await edit({})).statusCode).toBe(200);
      expect((await edit({ addVariants: [{ label: { en: "5 kg" } }] })).json().variants).toHaveLength(2);
      const after = (await db.select().from(auditLog).where(eq(auditLog.entityId, riceId))).filter((x) => x.action === "catalog.edit_item").length;
      expect(after).toBe(before);
      await db.execute(sql`update product_translations set approved = false where product_id = ${riceId} and locale = 'en'`);
      await edit({ name: { en: "Iranian rice!" } });
      const t = (await db.execute(sql`select approved from product_translations where product_id = ${riceId} and locale = 'en'`)).rows[0];
      expect((t as { approved: boolean }).approved).toBe(false);
    });
  });
});
