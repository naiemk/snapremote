import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, createDb, productRequests, products, runMigrations } from "@snapremote/db";
import { eq, sql } from "drizzle-orm";
import { ROLE_PERMISSIONS, listProductRequestsRoute } from "@snapremote/schemas";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { anonymise } from "../src/routes/account.js";
import { purgeRequestPii } from "../src/routes/requests.js";
import { implement } from "../src/registry.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";
const BASE = "http://localhost:3000";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping product request tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!available)("product requests and contact form", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let limited: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  const RUN = Date.now().toString(36);
  let seq = 0;
  const key = () => `key-${RUN}-${++seq}-xxxx`;

  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes });
    return { authorization: `Bearer ${t.token}` };
  }
  const post = (url: string, payload: unknown, headers: Record<string, string> = {}, a = app) => a.inject({ method: "POST", url, payload: payload as object, headers: { origin: BASE, ...headers } });
  const base = (over: Record<string, unknown> = {}) => ({ productName: "Saffron threads", country: "US", locale: "en", source: "search", idempotencyKey: key(), ...over });
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return { cookie: ok.cookies.map((c) => `${c.name}=${c.value}`).join("; "), id: ok.json().user.id as string };
  }

  beforeAll(async () => {
    let url = externalUrl ?? container!.getConnectionUri();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`create database preq_${RUN}`);
      await admin.end();
      const u = new URL(externalUrl);
      u.pathname = `/preq_${RUN}`;
      url = u.toString();
    }
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    const opts = { db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN };
    app = await buildApp({ ...opts, rateLimit: false });
    limited = await buildApp({ ...opts, rateLimit: true });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await limited?.close();
    await close?.();
    if (externalUrl) {
      const admin = new pg.Client({ connectionString: externalUrl });
      await admin.connect();
      await admin.query(`drop database if exists preq_${RUN} with (force)`);
      await admin.end();
    }
  });

  it("stores an anonymous request, idempotently, with optional contact", async () => {
    const b = base({ details: "Grade A", quantity: "2 packs", name: "Sara", email: "sara@example.com", whatsapp: "+46701234567", query: "safron" });
    const a = await post("/v1/product-requests", b);
    expect(a.statusCode).toBe(200);
    const again = await post("/v1/product-requests", b);
    expect(again.json().id).toBe(a.json().id);
    const [row] = await db.select().from(productRequests).where(eq(productRequests.id, a.json().id));
    expect(row).toMatchObject({ text: "Saffron threads", status: "new", kind: "product", source: "search", userId: null, email: "sara@example.com", whatsapp: "+46701234567", quantity: "2 packs", query: "safron" });
    expect((await post("/v1/product-requests", base({ email: "", whatsapp: "" }))).statusCode).toBe(200);
  });

  it("attaches the user id when a session exists", async () => {
    const s = await signIn(`preq${RUN}@example.com`);
    const r = await post("/v1/product-requests", base({ productName: "Barberries" }), { cookie: s.cookie });
    expect(r.statusCode).toBe(200);
    const [row] = await db.select().from(productRequests).where(eq(productRequests.id, r.json().id));
    expect(row?.userId).toBe(s.id);
  });

  it("honeypot returns success and stores nothing", async () => {
    const r = await post("/v1/product-requests", base({ productName: "Bot item", website: "http://spam.example" }));
    expect(r.statusCode).toBe(200);
    expect(r.json().id).toMatch(/[0-9a-f-]{36}/);
    expect(await db.select().from(productRequests).where(eq(productRequests.text, "Bot item"))).toHaveLength(0);
    const c = await post("/v1/contact", { message: "spam", email: "a@b.co", locale: "en", website: "x", idempotencyKey: key() });
    expect(c.statusCode).toBe(200);
    expect(await db.select().from(productRequests).where(eq(productRequests.details, "spam"))).toHaveLength(0);
  });

  it("validates input and caps the body size", async () => {
    for (const bad of [{ productName: "" }, { productName: "x".repeat(201) }, { email: "nope" }, { whatsapp: "0701234567" }, { country: "ZZ" }, { source: "other" }, { details: "d".repeat(1001) }, { quantity: "q".repeat(101) }, { query: "q".repeat(201) }]) {
      expect((await post("/v1/product-requests", base(bad))).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await post("/v1/product-requests", { ...base(), details: "x".repeat(20_000) })).statusCode).toBe(413);
    expect((await post("/v1/contact", { message: "hi", locale: "en", idempotencyKey: key() })).statusCode).toBe(400); // no way to reply
    expect((await post("/v1/contact", { message: "", email: "a@b.co", locale: "en", idempotencyKey: key() })).statusCode).toBe(400);
  });

  it("rate limits per IP (429 after 10 in the window), across both forms", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post(i % 2 ? "/v1/product-requests" : "/v1/contact", i % 2 ? base() : { message: "hello", email: "a@b.co", locale: "en", idempotencyKey: key() }, {}, limited)).statusCode);
    expect(codes.slice(0, 10).every((c) => c === 200)).toBe(true);
    expect(codes.slice(10)).toEqual([429, 429]);
  });

  it("stores a contact message with kind=contact (care issues need an order and an account)", async () => {
    const r = await post("/v1/contact", { name: "Lars", email: "lars@example.com", message: "Do you deliver to Malmo?", locale: "sv", source: "contact", idempotencyKey: key() });
    expect(r.statusCode).toBe(200);
    const [row] = await db.select().from(productRequests).where(eq(productRequests.id, r.json().id));
    expect(row).toMatchObject({ kind: "contact", details: "Do you deliver to Malmo?", email: "lars@example.com", countryCode: null, source: "contact" });
    const reader = await tokenHeaders(["requests:read"]);
    const list = (await app.inject({ method: "GET", url: "/v1/admin/product-requests?kind=contact", headers: reader })).json() as Json;
    expect(list.requests.map((x: { id: string }) => x.id)).toContain(r.json().id);
    const prod = (await app.inject({ method: "GET", url: "/v1/admin/product-requests", headers: reader })).json() as Json;
    expect(prod.requests.map((x: { id: string }) => x.id)).not.toContain(r.json().id);
  });

  it("enforces scopes: 401 without auth, 403 with the wrong scope", async () => {
    const wrong = await tokenHeaders(["catalog:read"]);
    const reader = await tokenHeaders(["requests:read"]);
    for (const url of ["/v1/admin/product-requests", "/v1/admin/product-requests/summary"]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
      expect((await app.inject({ method: "GET", url, headers: wrong })).statusCode).toBe(403);
      expect((await app.inject({ method: "GET", url, headers: reader })).statusCode).toBe(200);
    }
    const id = (await post("/v1/product-requests", base())).json().id;
    expect((await post(`/v1/admin/product-requests/${id}`, { status: "reviewing" })).statusCode).toBe(401);
    expect((await post(`/v1/admin/product-requests/${id}`, { status: "reviewing" }, reader)).statusCode).toBe(403);
  });

  it("lists with filters, newest first, paginated", async () => {
    const reader = await tokenHeaders(["requests:read"]);
    const mk = (productName: string, country: string, source: string) => post("/v1/product-requests", base({ productName, country, source }));
    await mk(`Lst A ${RUN}`, "CA", "chatbot");
    await mk(`Lst B ${RUN}`, "CA", "chatbot");
    await mk(`Lst C ${RUN}`, "SE", "landing");
    const get = async (q: string) => (await app.inject({ method: "GET", url: `/v1/admin/product-requests?${q}`, headers: reader })).json() as Json;
    const ca = await get("country=CA&source=chatbot");
    expect(ca.requests.map((r: { productName: string }) => r.productName)).toEqual([`Lst B ${RUN}`, `Lst A ${RUN}`]);
    expect(ca.total).toBe(2);
    expect((await get("country=CA&source=chatbot&limit=1&offset=1")).requests[0].productName).toBe(`Lst A ${RUN}`);
    expect((await get(`source=landing&from=${new Date(Date.now() + 60_000).toISOString()}`)).total).toBe(0);
    expect((await get("status=declined&country=CA")).total).toBe(0);
  });

  it("summary groups by normalised name with counts, countries and last seen", async () => {
    const reader = await tokenHeaders(["requests:read"]);
    const n = `Zafran ${RUN}`;
    await post("/v1/product-requests", base({ productName: n, country: "US" }));
    await post("/v1/product-requests", base({ productName: `  ${n.toUpperCase()}  `, country: "SE" }));
    await post("/v1/product-requests", base({ productName: n.replace(" ", "   "), country: "US" }));
    await post("/v1/product-requests", base({ productName: `Other ${RUN}` }));
    const sum = (await app.inject({ method: "GET", url: "/v1/admin/product-requests/summary", headers: reader })).json() as Json;
    const item = sum.items.find((i: { name: string }) => i.name === n.toLowerCase());
    expect(item).toMatchObject({ count: 3, countries: ["SE", "US"] });
    expect(Date.parse(item.lastSeen)).toBeGreaterThan(0);
    expect(sum.items.findIndex((i: { name: string }) => i.name === n.toLowerCase())).toBeLessThan(sum.items.findIndex((i: { name: string }) => i.name === `other ${RUN}`));
    const none = (await app.inject({ method: "GET", url: `/v1/admin/product-requests/summary?to=${new Date(Date.now() - 86_400_000).toISOString()}`, headers: reader })).json() as Json;
    expect(none.items).toEqual([]);
  });

  it("update sets status, note and linked product, and is audited", async () => {
    const id = (await post("/v1/product-requests", base({ productName: `Upd ${RUN}` }))).json().id as string;
    const writer = await tokenHeaders(["requests:write"]);
    const [p] = await db.insert(products).values({ slug: `linked-${RUN}`, status: "draft", unit: "kg" }).returning();
    const r = await post(`/v1/admin/product-requests/${id}`, { status: "added", note: "Stocked now", linkedProductId: p!.id }, writer);
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ status: "added", note: "Stocked now", linkedProductId: p!.id });
    expect(r.json().resolvedAt).not.toBeNull();
    const re = await post(`/v1/admin/product-requests/${id}`, { status: "reviewing" }, writer);
    expect(re.json()).toMatchObject({ status: "reviewing", resolvedAt: null, note: "Stocked now" });
    expect((await post(`/v1/admin/product-requests/${id}`, { status: "bogus" }, writer)).statusCode).toBe(400);
    expect((await post(`/v1/admin/product-requests/${id}`, { status: "added", linkedProductId: "00000000-0000-4000-8000-000000000000" }, writer)).statusCode).toBe(404);
    expect((await post("/v1/admin/product-requests/00000000-0000-4000-8000-000000000000", { status: "added" }, writer)).statusCode).toBe(404);
    const audits = (await db.select().from(auditLog).where(eq(auditLog.entityId, id))).filter((a) => a.action === "product_request.update");
    expect(audits).toHaveLength(2);
    expect(audits[0]?.before).toMatchObject({ status: "new" });
    for (const a of audits) {
      const text = JSON.stringify([a.before, a.after]);
      expect(Object.keys(a.before as object).sort()).toEqual(["id", "linkedProductId", "note", "resolvedAt", "status"]);
      expect(text).not.toContain("Saffron");
      expect(text).not.toMatch(/email|whatsapp|name"/);
    }
  });

  it("account anonymise nulls the PII on that user's requests", async () => {
    const s = await signIn(`preqanon${RUN}@example.com`);
    const pr = await post("/v1/product-requests", base({ productName: `Anon ${RUN}`, name: "Erik", email: "erik@example.com", whatsapp: "+46701112233", contact: "0701234567" }), { cookie: s.cookie });
    const [stored] = await db.select().from(productRequests).where(eq(productRequests.id, pr.json().id));
    expect(stored?.contact).toBe("0701234567");
    const ct = await post("/v1/contact", { name: "Erik", whatsapp: "+46701112233", message: "my phone is private", locale: "en", idempotencyKey: key() }, { cookie: s.cookie });
    await anonymise(db, s.id);
    for (const id of [pr.json().id, ct.json().id]) {
      const [row] = await db.select().from(productRequests).where(eq(productRequests.id, id));
      expect(row).toMatchObject({ name: null, email: null, whatsapp: null, contact: null });
    }
    const [c] = await db.select().from(productRequests).where(eq(productRequests.id, ct.json().id));
    expect(c?.details).toBeNull();
    const [p] = await db.select().from(productRequests).where(eq(productRequests.id, pr.json().id));
    expect(p?.text).toBe(`Anon ${RUN}`);
  });

  it("anonymise also erases anonymous rows filed with the user's email; export includes them", async () => {
    const email = `preqmail${RUN}@example.com`;
    const s2 = await signIn(email);
    const anon = await post("/v1/contact", { name: "Anon", email: email.toUpperCase(), message: "private words", locale: "en", idempotencyKey: key() });
    const anonProd = await post("/v1/product-requests", base({ productName: `Keep ${RUN}`, details: "keep this", email, query: "q" }));
    const other = await post("/v1/contact", { email: "other@example.com", message: "not mine", locale: "en", idempotencyKey: key() });
    const exp = (await app.inject({ method: "GET", url: "/v1/account/export", headers: { cookie: s2.cookie } })).json() as Json;
    expect(exp.productRequests.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([anon.json().id, anonProd.json().id]));
    expect(exp.productRequests.map((r: { id: string }) => r.id)).not.toContain(other.json().id);
    await anonymise(db, s2.id);
    const [a] = await db.select().from(productRequests).where(eq(productRequests.id, anon.json().id));
    expect(a).toMatchObject({ name: null, email: null, whatsapp: null, details: null });
    const [p] = await db.select().from(productRequests).where(eq(productRequests.id, anonProd.json().id));
    expect(p).toMatchObject({ email: null, query: null, details: "keep this" });
    const [o] = await db.select().from(productRequests).where(eq(productRequests.id, other.json().id));
    expect(o).toMatchObject({ email: "other@example.com", details: "not mine" });
  });

  it("retention purge nulls identity after 365 days and contact text after 180", async () => {
    const mk = async (kind: "product" | "contact", days: number) => {
      const r = kind === "contact"
        ? await post("/v1/contact", { name: "N", email: "n@example.com", message: "msg", locale: "en", idempotencyKey: key() })
        : await post("/v1/product-requests", base({ name: "N", email: "n@example.com", contact: "@handle", details: "d" }));
      const id = r.json().id as string;
      await db.execute(sql`update product_requests set created_at = now() - make_interval(days => ${days}) where id = ${id}`);
      return id;
    };
    const old = await mk("contact", 400);
    const mid = await mk("contact", 200);
    const midProd = await mk("product", 200);
    const oldProd = await mk("product", 400);
    const fresh = await mk("contact", 5);
    await purgeRequestPii(db);
    const get = async (id: string) => (await db.select().from(productRequests).where(eq(productRequests.id, id)))[0]!;
    expect(await get(old)).toMatchObject({ name: null, email: null, details: null });
    expect(await get(mid)).toMatchObject({ name: "N", email: "n@example.com", details: null });
    expect(await get(midProd)).toMatchObject({ email: "n@example.com", contact: "@handle", details: "d" });
    expect(await get(oldProd)).toMatchObject({ email: null, contact: null, details: "d" });
    expect(await get(fresh)).toMatchObject({ email: "n@example.com", details: "msg" });
  });

  it("the legacy catalog path shares the requests rate bucket and answers 429 with retry-after", async () => {
    const ip = "10.9.8.7";
    const legacy = () => limited.inject({ method: "POST", url: "/v1/catalog/product-requests", remoteAddress: ip, payload: { text: "Thing", country: "US", locale: "en", idempotencyKey: key() }, headers: { origin: BASE } });
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await legacy()).statusCode);
    expect(codes.every((c) => c === 200)).toBe(true);
    const viaNew = await limited.inject({ method: "POST", url: "/v1/product-requests", remoteAddress: ip, payload: base(), headers: { origin: BASE } });
    expect(viaNew.statusCode).toBe(429);
    expect(viaNew.headers["retry-after"]).toBe("600");
  });

  it("support role holds requests scopes; optionalPrincipal is refused on non-public routes", () => {
    expect(ROLE_PERMISSIONS.support).toEqual(expect.arrayContaining(["requests:read", "requests:write"]));
    expect(() => implement(listProductRequestsRoute, { tags: ["x"], optionalPrincipal: true, handler: async () => ({ requests: [], total: 0 }) })).toThrow(/optionalPrincipal/);
  });

  it("summary totalRequests counts every match, not the scanned rows", async () => {
    const reader = await tokenHeaders(["requests:read"]);
    const sum = (await app.inject({ method: "GET", url: "/v1/admin/product-requests/summary?limit=1", headers: reader })).json() as Json;
    const list = (await app.inject({ method: "GET", url: "/v1/admin/product-requests?limit=1", headers: reader })).json() as Json;
    expect(sum.totalRequests).toBe(list.total);
  });
});
