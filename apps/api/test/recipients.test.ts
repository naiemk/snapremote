import { delegateCreator } from "./delegate.js";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { apiTokens, auditLog, countries, createDb, runMigrations, addresses, serviceAreas } from "@snapremote/db";
import { and, eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { generateToken } from "../src/auth/tokens.js";
import { hashConfirmToken } from "../src/routes/recipients.js";
const MAILBOX_TOKEN = "test-dev-mailbox-token-0123456789abcdef";

let container: StartedPostgreSqlContainer | undefined;
const externalUrl = process.env.TEST_DATABASE_URL;
try {
  if (!externalUrl) container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const probe = new pg.Client({ connectionString: externalUrl ?? container!.getConnectionUri(), connectionTimeoutMillis: 5000 });
  await probe.connect();
  await probe.end();
} catch (err) {
  console.warn("Docker/Postgres unavailable, skipping recipients tests:", (err as Error).message);
  await container?.stop().catch(() => undefined);
  container = undefined;
  if (externalUrl) throw err;
}

const BASE = "http://localhost:3000";
const available = Boolean(container ?? externalUrl);
afterAll(async () => {
  await container?.stop();
});

describe.skipIf(!available)("recipients, addresses, service areas, confirm links, country switch", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDb>["db"];
  let close: () => Promise<void>;
  let alice: string;
  let bob: string;
  let staff: Record<string, string>;
  let admin: Record<string, string>;

  const cookiesOf = (res: { cookies: { name: string; value: string }[] }) => res.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  async function signIn(email: string) {
    await app.inject({ method: "POST", url: "/v1/auth/email-otp/send-verification-otp", payload: { email, type: "sign-in" }, headers: { origin: BASE } });
    const { entry } = (await app.inject({ url: `/v1/dev/mailbox?email=${email}`, headers: { "x-dev-mailbox-token": MAILBOX_TOKEN } })).json();
    const ok = await app.inject({ method: "POST", url: "/v1/auth/sign-in/email-otp", payload: { email, otp: entry.otp }, headers: { origin: BASE } });
    return cookiesOf(ok);
  }
  async function tokenHeaders(scopes: string[]) {
    const t = generateToken();
    await db.insert(apiTokens).values({ name: "t", prefix: t.prefix, tokenHash: t.hash, scopes, createdBy: await delegateCreator(db) });
    return { authorization: `Bearer ${t.token}` };
  }
  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, headers: Record<string, string>, payload?: unknown) =>
    app.inject({ method, url, headers: { origin: BASE, ...headers }, ...(payload === undefined ? {} : { payload: payload as object }) });
  const as = (cookie: string) => ({ cookie });
  const lookup = (token: string) => call("POST", "/v1/confirm/lookup", {}, { token });
  const submit = (token: string, body: object = {}) => call("POST", "/v1/confirm", {}, { token, ...body });

  const US = { street: "1 Main St", city: "Austin", state: "TX", zip: "78701" };
  const IR = { province: "Tehran", city: "Tehran", district: "Saadat Abad", mainStreet: "Valiasr", plaque: "12" };
  async function newRecipient(cookie: string, countryCode = "US", phone = countryCode === "IR" ? "09123456789" : "+12025550123") {
    const res = await call("POST", "/v1/recipients", as(cookie), { name: "Mom", countryCode, phone });
    expect(res.statusCode).toBe(200);
    return res.json().id as string;
  }

  beforeAll(async () => {
    const url = externalUrl ?? container!.getConnectionUri();
    await runMigrations(url);
    const d = createDb(url);
    db = d.db;
    close = d.close;
    app = await buildApp({ db, logLevel: process.env.TEST_LOG ?? "silent", baseUrl: BASE, devMode: true, devMailbox: true, devMailboxToken: MAILBOX_TOKEN, rateLimit: false });
    alice = await signIn("alice@example.com");
    bob = await signIn("bob@example.com");
    staff = await tokenHeaders(["areas:read", "areas:write"]);
    admin = await tokenHeaders(["countries:write", "areas:read", "areas:write"]);
  }, 120_000);

  afterAll(async () => {
    await db.update(countries).set({ enabled: true });
    await app?.close();
    await close?.();
  });

  it("rejects a city that is not in the country's list", async () => {
    const rid = await newRecipient(alice, "IR");
    const mashhad = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: { ...IR, city: "Mashhad", province: "Razavi Khorasan" }, lat: 36.3, lng: 59.6 });
    expect([mashhad.statusCode, mashhad.json().code]).toEqual([400, "validation_error"]);
    expect(JSON.stringify(mashhad.json())).toContain("Choose a city from the list");
    const typed = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: { ...IR, city: "tehran-ish" }, lat: 35.7, lng: 51.4 });
    expect(typed.statusCode).toBe(400);
    const wrongProvince = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: { ...IR, province: "Fars" }, lat: 35.7, lng: 51.4 });
    expect(wrongProvince.statusCode).toBe(400);
    const us = await newRecipient(alice, "US");
    const springfield = await call("POST", `/v1/recipients/${us}/addresses`, as(alice), { countryCode: "US", fields: { ...US, city: "Nowhereville" } });
    expect(springfield.statusCode).toBe(400);
    const ok = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 });
    expect(ok.statusCode).toBe(200);
  });

  it("geo_search is public, validates input and returns a point or null (fetch mocked)", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify([{ lat: "35.71", lon: "51.41" }]), { status: 200 })) as typeof fetch;
    try {
      const hit = await app.inject({ method: "GET", url: "/v1/geo/search?country=IR&city=Tehran&q=Valiasr%20street" });
      expect([hit.statusCode, hit.json()]).toEqual([200, { point: { lat: 35.71, lng: 51.41 } }]);
      globalThis.fetch = (async () => { throw new Error("down"); }) as typeof fetch;
      const down = await app.inject({ method: "GET", url: "/v1/geo/search?country=IR&city=Tehran&q=Another%20street" });
      expect([down.statusCode, down.json()]).toEqual([200, { point: null }]);
      const bad = await app.inject({ method: "GET", url: "/v1/geo/search?country=IR&city=Tehran&q=x" });
      expect(bad.statusCode).toBe(400);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("validates addresses per country and normalises phones", async () => {
    const bad = await call("POST", "/v1/recipients", as(alice), { name: "X", countryCode: "US", phone: "123" });
    expect(bad.statusCode).toBe(400);
    const rid = await newRecipient(alice, "SE", "070-123 45 67");
    const got = await call("GET", `/v1/recipients/${rid}`, as(alice));
    expect(got.json().phone).toBe("+46701234567");

    const badZip = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "SE", fields: { street: "x 1", postalCode: "1234", city: "Lund" } });
    expect(badZip.statusCode).toBe(400);
    const ok = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "SE", fields: { street: "x 1", postalCode: "22222", city: "Lund" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().fields.postalCode).toBe("222 22");

    const wrongCountry = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "US", fields: US });
    expect(wrongCountry.json().code).toBe("country_mismatch");

    const ir = await newRecipient(alice, "IR", "0912 345 6789");
    const noPin = await call("POST", `/v1/recipients/${ir}/addresses`, as(alice), { countryCode: "IR", fields: IR });
    expect(noPin.statusCode).toBe(200);
    expect(noPin.json()).toMatchObject({ pinRequired: false, lat: null });
    const withPin = await call("POST", `/v1/recipients/${ir}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4, pinAccuracyM: 15 });
    expect(withPin.statusCode).toBe(200);
    expect(withPin.json()).toMatchObject({ pinRequired: false, lat: 35.7, lng: 51.4 });

    const ae = await newRecipient(alice, "AE");
    const aeOk = await call("POST", `/v1/recipients/${ae}/addresses`, as(alice), { countryCode: "AE", fields: { emirate: "Dubai", area: "Marina", building: "T3" } });
    expect(aeOk.statusCode).toBe(200);
  });

  it("buyers only see and change their own data; anonymous and staff are refused", async () => {
    const rid = await newRecipient(alice);
    const addr = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "US", fields: US })).json().id as string;
    for (const [m, u, p] of [
      ["GET", `/v1/recipients/${rid}`, undefined],
      ["PATCH", `/v1/recipients/${rid}`, { name: "Hax" }],
      ["DELETE", `/v1/recipients/${rid}`, undefined],
      ["POST", `/v1/recipients/${rid}/addresses`, { countryCode: "US", fields: US }],
      ["PATCH", `/v1/addresses/${addr}`, { fields: US }],
      ["DELETE", `/v1/addresses/${addr}`, undefined],
      ["GET", `/v1/addresses/${addr}/service-area`, undefined],
      ["POST", `/v1/addresses/${addr}/confirm-link`, {}],
    ] as const) {
      const res = await call(m, u, as(bob), p);
      expect(res.statusCode, `${m} ${u}`).toBe(404);
    }
    const bobList = (await call("GET", "/v1/recipients", as(bob))).json();
    expect(bobList.recipients).toHaveLength(0);
    expect((await call("GET", "/v1/recipients", {})).statusCode).toBe(401);
    expect((await call("GET", "/v1/recipients", staff)).statusCode).toBe(403);

    const del = await call("DELETE", `/v1/recipients/${rid}`, as(alice));
    expect(del.statusCode).toBe(200);
    expect((await call("GET", `/v1/recipients/${rid}`, as(alice))).statusCode).toBe(404);
  });

  it("service areas: staff scopes, polygon check, days and windows", async () => {
    expect((await call("GET", "/v1/admin/service-areas", as(alice))).statusCode).toBe(403);
    expect((await call("POST", "/v1/admin/service-areas", await tokenHeaders(["areas:read"]), { countryCode: "SE", slug: "x-area", name: { en: "X" } })).statusCode).toBe(403);

    const poly = { type: "Polygon", coordinates: [[[18.0, 59.2], [18.2, 59.2], [18.2, 59.4], [18.0, 59.4], [18.0, 59.2]]] };
    const created = await call("POST", "/v1/admin/service-areas", staff, { countryCode: "SE", slug: "stockholm", name: { en: "Stockholm", sv: "Stockholm" }, polygon: poly, timezone: "Europe/Stockholm" });
    expect(created.statusCode).toBe(200);
    const id = created.json().id as string;
    expect((await call("POST", "/v1/admin/service-areas", staff, { countryCode: "SE", slug: "stockholm", name: { en: "dup" } })).statusCode).toBe(409);

    const days = await call("PUT", `/v1/admin/service-areas/${id}/delivery-days`, staff, { days: [{ weekday: 2, cutoffTime: "12:00", leadDays: 1, active: true }, { weekday: 5, cutoffTime: "10:30", leadDays: 2, active: true }] });
    expect(days.json().deliveryDays).toHaveLength(2);
    expect((await call("PUT", `/v1/admin/service-areas/${id}/delivery-days`, staff, { days: [{ weekday: 2, cutoffTime: "12:00", leadDays: 1, active: true }, { weekday: 2, cutoffTime: "12:00", leadDays: 1, active: true }] })).statusCode).toBe(400);
    const wins = await call("PUT", `/v1/admin/service-areas/${id}/delivery-windows`, staff, { windows: [{ label: "Evening", startsAt: "17:00", endsAt: "20:00", active: true }] });
    expect(wins.json().deliveryWindows[0]).toMatchObject({ label: "Evening", startsAt: "17:00" });
    expect((await call("PUT", `/v1/admin/service-areas/${id}/delivery-windows`, staff, { windows: [{ label: "Bad", startsAt: "20:00", endsAt: "17:00", active: true }] })).statusCode).toBe(400);

    const rid = await newRecipient(alice, "SE");
    const inside = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "SE", fields: { street: "a 1", postalCode: "11151", city: "Stockholm" }, lat: 59.3, lng: 18.1 })).json();
    expect(inside.serviceCheck).toMatchObject({ served: true, area: { slug: "stockholm" } });
    expect(inside.serviceCheck.deliveryDays.map((d: { weekday: number }) => d.weekday)).toEqual([2, 5]);
    expect(inside.serviceCheck.deliveryWindows).toHaveLength(1);
    const outside = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "SE", fields: { street: "a 1", postalCode: "11151", city: "Stockholm" }, lat: 55.6, lng: 13.0 })).json();
    expect(outside.serviceCheck).toMatchObject({ served: false, reason: "outside_areas", area: null });
    const nopin = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "SE", fields: { street: "a 1", postalCode: "11151", city: "Stockholm" } })).json();
    expect(nopin.serviceCheck).toMatchObject({ served: false, reason: "no_pin" });
    expect((await call("GET", `/v1/addresses/${inside.id}/service-area`, as(alice))).json().served).toBe(true);

    await call("PATCH", `/v1/admin/service-areas/${id}`, staff, { active: false });
    expect((await call("GET", `/v1/addresses/${inside.id}/service-area`, as(alice))).json().served).toBe(false);
    const [audit] = await db.select().from(auditLog).where(and(eq(auditLog.entityType, "service_area"), eq(auditLog.entityId, id), eq(auditLog.action, "service_area.update")));
    expect(audit).toBeTruthy();
  });

  it("IR with no pin: city centroid decides; two areas is no_pin, a polygon area rejects Karaj, a null-polygon area accepts", async () => {
    await db.update(serviceAreas).set({ active: false }).where(eq(serviceAreas.countryCode, "IR"));
    const rid = await newRecipient(alice, "IR");
    const karaj = { ...IR, province: "Alborz", city: "Karaj" };
    const mk = (slug: string, polygon?: object) => call("POST", "/v1/admin/service-areas", staff, { countryCode: "IR", slug, name: { en: slug }, ...(polygon ? { polygon } : {}), timezone: "Asia/Tehran" });
    const box = { type: "Polygon", coordinates: [[[51.0, 35.5], [51.8, 35.5], [51.8, 35.9], [51.0, 35.9], [51.0, 35.5]]] };
    const a1 = (await mk("ir-test-a", box)).json().id as string;
    const addr = async (fields: object) => (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields })).json();
    // one polygon area: Tehran centroid inside, Karaj centroid outside
    expect((await addr(IR)).serviceCheck).toMatchObject({ served: true, area: { slug: "ir-test-a" } });
    expect((await addr(karaj)).serviceCheck).toMatchObject({ served: false, reason: "outside_areas" });
    // two areas both covering Tehran: cannot choose
    const a2 = (await mk("ir-test-b", box)).json().id as string;
    expect((await addr(IR)).serviceCheck).toMatchObject({ served: false, reason: "no_pin" });
    await db.update(serviceAreas).set({ active: false }).where(eq(serviceAreas.countryCode, "IR"));
    // a single null-polygon area covers the whole country
    const a3 = (await mk("ir-test-all")).json().id as string;
    expect(a1 && a2 && a3).toBeTruthy();
    expect((await addr(karaj)).serviceCheck).toMatchObject({ served: true, area: { slug: "ir-test-all" } });
    await db.update(serviceAreas).set({ active: false }).where(eq(serviceAreas.countryCode, "IR"));
  });

  it("country kill switch: admin only, audited, hides and rejects IR", async () => {
    const rid = await newRecipient(alice, "IR", "09123456789");
    await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 });
    const before = (await call("GET", "/v1/recipients", as(alice))).json();
    expect(before.recipients.some((r: { id: string }) => r.id === rid)).toBe(true);

    expect((await call("PATCH", "/v1/admin/countries/IR", staff, { enabled: false, reason: "pilot paused" })).statusCode).toBe(403);
    expect((await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: false })).statusCode).toBe(400);
    const off = await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: false, reason: "pilot paused" });
    expect(off.json()).toEqual({ code: "IR", enabled: false });
    const [row] = await db.select().from(auditLog).where(and(eq(auditLog.action, "country.set_enabled"), eq(auditLog.entityId, "IR")));
    expect(row!.after).toMatchObject({ enabled: false, reason: "pilot paused" });
    expect(row!.before).toMatchObject({ enabled: true });

    const after = (await call("GET", "/v1/recipients", as(alice))).json();
    expect(after.recipients.some((r: { id: string }) => r.id === rid)).toBe(false);
    expect(after.unavailableCount).toBeGreaterThanOrEqual(1);
    expect((await call("POST", "/v1/recipients", as(alice), { name: "A", countryCode: "IR", phone: "09123456789" })).json().code).toBe("country_disabled");
    expect((await call("GET", `/v1/recipients/${rid}`, as(alice))).json().code).toBe("country_disabled");
    expect((await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 })).json().code).toBe("country_disabled");

    await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: true, reason: "back on" });
    expect((await call("GET", "/v1/recipients", as(alice))).json().recipients.some((r: { id: string }) => r.id === rid)).toBe(true);
  });

  it("confirm link: public, single use, expiry, correction, audit, kill switch", async () => {
    const rid = await newRecipient(alice, "IR", "09123456789");
    const a = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 })).json();
    const link = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    expect(link.path).toBe(`/confirm/${link.token}`);
    const [stored] = await db.select().from(addresses).where(eq(addresses.id, a.id));
    expect(stored!.confirmTokenHash).toBe(hashConfirmToken(link.token));
    expect(stored!.confirmTokenHash).not.toContain(link.token);

    const page = await lookup(link.token);
    expect(page.statusCode).toBe(200);
    expect(page.json()).toMatchObject({ recipientName: "Mom", countryCode: "IR", mapPin: "recommended", lat: 35.7 });
    expect((await lookup("x".repeat(43))).statusCode).toBe(404);

    // The pin is optional for Iran; send a corrected one anyway.
    const done = await submit(link.token, { fields: { ...IR, plaque: "14" }, lat: 35.71, lng: 51.41, pinAccuracyM: 8 });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ confirmed: true, corrected: true, addressId: a.id });
    const [after] = await db.select().from(addresses).where(eq(addresses.id, a.id));
    expect(after!.confirmedAt).toBeTruthy();
    expect(after!.confirmTokenHash).toBeNull();
    expect((after!.fields as Record<string, string>).plaque).toBe("14");

    expect((await submit(link.token, {})).statusCode).toBe(404);
    expect((await lookup(link.token)).statusCode).toBe(404);
    const [audit] = await db.select().from(auditLog).where(and(eq(auditLog.action, "address.confirm_by_link"), eq(auditLog.entityId, a.id)));
    expect(audit!.actorId).toBeNull();
    const created = await db.select().from(auditLog).where(and(eq(auditLog.action, "address.confirm_link_create"), eq(auditLog.entityId, a.id)));
    expect(JSON.stringify(created[0]!.after)).not.toContain(link.token);

    // Confirm as-is, then expiry and replacement.
    const l2 = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    const l3 = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    expect((await lookup(l2.token)).statusCode).toBe(404);
    await db.update(addresses).set({ confirmTokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(addresses.id, a.id));
    expect((await lookup(l3.token)).statusCode).toBe(410);
    expect((await submit(l3.token, {})).statusCode).toBe(410);
    await db.update(addresses).set({ confirmTokenExpiresAt: new Date(Date.now() + 60_000) }).where(eq(addresses.id, a.id));
    const asIs = await submit(l3.token);
    expect(asIs.json()).toMatchObject({ confirmed: true, corrected: false });

    // Invalid correction keeps the token usable; disabled country blocks it.
    const l4 = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    expect((await submit(l4.token, { fields: { ...IR, postalCode: "12" } })).statusCode).toBe(400);
    await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: false, reason: "test off" });
    // Switching a country off also destroys its pending links.
    expect((await lookup(l4.token)).json().code).toBe("link_invalid");
    const [cleared] = await db.select().from(addresses).where(eq(addresses.id, a.id));
    expect(cleared!.confirmTokenHash).toBeNull();
    expect(cleared!.confirmTokenExpiresAt).toBeNull();
    await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: true, reason: "test on" });
    expect((await submit(l4.token, {})).statusCode).toBe(404);
  });
  it("kill switch also blocks address update and archive (recipient archive too)", async () => {
    const rid = await newRecipient(alice, "IR", "09123456789");
    const a = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 })).json();
    await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: false, reason: "test off" });
    try {
      expect((await call("PATCH", `/v1/addresses/${a.id}`, as(alice), { fields: IR, lat: 35.7, lng: 51.4 })).json().code).toBe("country_disabled");
      expect((await call("DELETE", `/v1/addresses/${a.id}`, as(alice))).json().code).toBe("country_disabled");
      expect((await call("DELETE", `/v1/recipients/${rid}`, as(alice))).json().code).toBe("country_disabled");
      expect((await call("GET", `/v1/addresses/${a.id}/service-area`, as(alice))).json().code).toBe("country_disabled");
    } finally {
      await call("PATCH", "/v1/admin/countries/IR", admin, { enabled: true, reason: "test on" });
    }
    expect((await call("DELETE", `/v1/addresses/${a.id}`, as(alice))).statusCode).toBe(200);
  });

  it("two concurrent confirm submissions: exactly one succeeds", async () => {
    const rid = await newRecipient(alice, "US");
    const a = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "US", fields: US })).json();
    const link = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    const results = await Promise.all([submit(link.token), submit(link.token)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 404]);
    const confirms = await db.select().from(auditLog).where(and(eq(auditLog.action, "address.confirm_by_link"), eq(auditLog.entityId, a.id)));
    expect(confirms).toHaveLength(1);
  });

  it("confirm audit stores before/after fields and pin; token is not in the log", async () => {
    const rid = await newRecipient(alice, "IR", "09123456789");
    const a = (await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 35.7, lng: 51.4 })).json();
    const link = (await call("POST", `/v1/addresses/${a.id}/confirm-link`, as(alice), {})).json();
    expect((await submit(link.token, { fields: { ...IR, plaque: "99" }, lat: 35.72, lng: 51.42 })).statusCode).toBe(200);
    const [row] = await db.select().from(auditLog).where(and(eq(auditLog.action, "address.confirm_by_link"), eq(auditLog.entityId, a.id)));
    expect(row!.before).toMatchObject({ fields: { plaque: "12" }, lat: "35.700000", confirmedAt: null });
    expect(row!.after).toMatchObject({ fields: { plaque: "99" }, lat: "35.720000" });
    expect(JSON.stringify([row!.before, row!.after, row!.action, row!.entityId])).not.toContain(link.token);
  });

  it("rejects pins outside the country", async () => {
    const rid = await newRecipient(alice, "IR", "09123456789");
    const res = await call("POST", `/v1/recipients/${rid}/addresses`, as(alice), { countryCode: "IR", fields: IR, lat: 1, lng: 1 });
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(res.json())).toContain("outside this country");
  });

  it("emptying a polygon needs an explicit wholeCountry flag", async () => {
    const poly = { type: "Polygon", coordinates: [[[10.0, 56.0], [10.5, 56.0], [10.5, 56.5], [10.0, 56.5], [10.0, 56.0]]] };
    const id = (await call("POST", "/v1/admin/service-areas", staff, { countryCode: "SE", slug: "polygon-guard", name: { en: "G" }, polygon: poly })).json().id as string;
    expect((await call("PATCH", `/v1/admin/service-areas/${id}`, staff, { polygon: null })).json().code).toBe("whole_country_required");
    const ok = await call("PATCH", `/v1/admin/service-areas/${id}`, staff, { polygon: null, wholeCountry: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().polygon).toBeNull();
    await call("PATCH", `/v1/admin/service-areas/${id}`, staff, { active: false });
  });

  it("confirm endpoints are rate limited per IP", async () => {
    const limited = await buildApp({ db, logLevel: "silent", baseUrl: BASE, devMode: true, rateLimit: true });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 25; i++) codes.push((await limited.inject({ method: "POST", url: "/v1/confirm/lookup", payload: { token: "x".repeat(43) } })).statusCode);
      expect(codes.slice(0, 20).every((c) => c === 404)).toBe(true);
      expect(codes).toContain(429);
    } finally {
      await limited.close();
    }
  });
  it("a recipient needs a phone (400), and an IR address without a pin is accepted at checkout; the kill switch still wins", async () => {
    const { validateDeliveryTarget } = await import("../src/orders/pricing.js");
    const irPoly = { type: "Polygon", coordinates: [[[51.0, 35.5], [51.8, 35.5], [51.8, 35.9], [51.0, 35.9], [51.0, 35.5]]] };
    const irArea = await call("POST", "/v1/admin/service-areas", staff, { countryCode: "IR", slug: "tehran-pin-opt", name: { en: "Tehran" }, polygon: irPoly, timezone: "Asia/Tehran" });
    expect(irArea.statusCode).toBe(200);
    await call("PUT", `/v1/admin/service-areas/${irArea.json().id}/delivery-days`, staff, { days: [{ weekday: 2, cutoffTime: "12:00", leadDays: 1, active: true }] });
    const rid = await newRecipient(alice, "IR", "0912 345 6789");
    const [uid] = (await db.execute(sql`select user_id from recipients where id = ${rid}`)).rows as { user_id: string }[];
    expect((await call("POST", "/v1/recipients", as(alice), { name: "No Phone", countryCode: "IR" })).statusCode).toBe(400);
    const [a] = await db.insert(addresses).values({ recipientId: rid, countryCode: "IR", fields: IR, pinRequired: false }).returning();
    const target = { recipientId: rid, addressId: a!.id, deliveryDate: "2030-01-01", windowId: null };
    await expect(validateDeliveryTarget(db, uid!.user_id, target)).resolves.toMatchObject({ asap: false });
    await db.update(countries).set({ enabled: false }).where(eq(countries.code, "IR"));
    try {
      await expect(validateDeliveryTarget(db, uid!.user_id, target)).rejects.toMatchObject({ status: 409, code: "country_disabled" });
    } finally {
      await db.update(countries).set({ enabled: true }).where(eq(countries.code, "IR"));
    }
  });
});
